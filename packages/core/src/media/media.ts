import { randomUUID } from 'node:crypto'
import { mkdir, open, realpath, unlink } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import sharp, { type OutputInfo } from 'sharp'
import type { Database } from '@crm/db'
import type { GeneratedImage } from '../ai/openai.ts'
import { NetworkError, publicFetch, type FetchPolicy, type Resolver } from '../ai/public-fetch.ts'
import { imageFileName, legacyMediaId, namedMediaPath, storedImageName, type ImageDescription } from './image-name.ts'
import { maxImageWidth } from './image-size.ts'

export { maxImageWidth }
export const maxDownloadBytes = 20 * 1024 * 1024

export interface StoredMedia {
  id: string
  width: number
  height: number
  byteSize: number
}

export class MediaError extends Error {
  override name = 'MediaError'
  readonly code: 'download_failed' | 'invalid_image'
  constructor(code: MediaError['code'], message: string) {
    super(message)
    this.code = code
  }
}

/** Địa chỉ công khai của ảnh. */
export const mediaPrefix = (publicUrl: string) => `${publicUrl.replace(/\/$/, '')}/media/`
export const mediaUrl = (publicUrl: string, name: string) => mediaPrefix(publicUrl) + (name.endsWith('.webp') ? name : name + '.webp')

/** Dùng chung cho /media và webhook. Bên gọi chịu trách nhiệm đóng file. */
async function openStoredWebp(db: Database, mediaDir: string, key: { filename: string } | { id: string }) {
  let query = db.selectFrom('media_files').select(['id', 'file_path', 'byte_size']).where('mime_type', '=', 'image/webp')
  if ('id' in key) {
    query = query.where('id', '=', key.id)
  } else {
    const legacyId = legacyMediaId(key.filename)
    const path = namedMediaPath(key.filename)
    if (legacyId) query = query.where('id', '=', legacyId)
    else if (path) query = query.where('file_path', '=', path)
    else return null
  }
  const row = await query.executeTakeFirst()
  if (!row) return null
  const filename = storedImageName(row.id, row.file_path)
  if (!filename || ('filename' in key && key.filename !== filename)) return null
  // Chấp nhận cả hai kiểu dấu phân cách khi chuyển dữ liệu giữa Windows và Linux.
  const parts = row.file_path.split(/[\\/]/)
  if (parts.some(p => !p || p === '.' || p === '..' || p.includes(':'))) return null
  try {
    const root = await realpath(mediaDir)
    const path = await realpath(join(root, ...parts))
    const local = relative(root, path)
    if (isAbsolute(local) || local === '..' || local.startsWith('..' + sep)) return null
    const file = await open(path, 'r')
    try {
      const stat = await file.stat()
      if (stat.isFile() && stat.size === row.byte_size) return { file, id: row.id, size: stat.size }
    } catch (error) {
      await file.close()
      throw error
    }
    await file.close()
    return null
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '')) return null
    throw error
  }
}

/** Đọc bản WebP đã lưu, không cần gọi qua mạng hay tạo lại ảnh. */
export async function readStoredWebp(db: Database, mediaDir: string, mediaId: string): Promise<Buffer | null> {
  const stored = await openStoredWebp(db, mediaDir, { id: mediaId })
  if (!stored) return null
  try {
    if (stored.size < 12 || stored.size > maxDownloadBytes) return null
    const bytes = await stored.file.readFile()
    if (bytes.length !== stored.size || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP') return null
    return bytes
  } finally { await stored.file.close() }
}

/** URL bất biến, kể cả sau khi xóa bài. Chỉ phát file WebP đã đăng ký trong media_files. */
export async function serveImage(db: Database, mediaDir: string, filename: string, request: Request): Promise<Response> {
  const stored = await openStoredWebp(db, mediaDir, { filename })
  if (!stored) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } })
  const { file, id, size } = stored
  let streaming = false
  try {
    const etag = '"' + id + '"'
    const headers = new Headers({
      'Content-Type': 'image/webp', 'Content-Length': String(size), ETag: etag,
      'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*',
    })
    if (request.headers.get('if-none-match')?.split(',').some(tag => [etag, '*'].includes(tag.trim().replace(/^W\//, '')))) {
      return new Response(null, { status: 304, headers })
    }
    if (request.method === 'HEAD') return new Response(null, { headers })
    // Node và DOM khai báo khác kiểu BYOBReader cho cùng Web Stream.
    const body = file.readableWebStream({ autoClose: true }) as unknown as ReadableStream<Uint8Array>
    const response = new Response(body, { headers })
    streaming = true
    return response
  } finally { if (!streaming) await file.close() }
}

/** Ảnh nhà cung cấp trả về bằng url: chỉ nhận HTTPS công khai (policy chặt), tối đa 20 MB. */
async function download(url: string, policy: FetchPolicy, resolve?: Resolver): Promise<Buffer> {
  try {
    const response = await publicFetch(url, { method: 'GET', maxBytes: maxDownloadBytes, signal: AbortSignal.timeout(120_000) }, policy, resolve)
    if (response.status !== 200) throw new MediaError('download_failed', `Không tải được ảnh từ nhà cung cấp (mã ${response.status}).`)
    return Buffer.from(await response.arrayBuffer())
  } catch (error) {
    if (error instanceof NetworkError) throw new MediaError('download_failed', `Không tải được ảnh từ nhà cung cấp: ${error.message}`)
    throw error
  }
}

/** Tạo tệp độc quyền, chỉ công khai qua media_files sau khi ghi xong và đóng tệp. */
export async function storeImage(db: Database, mediaDir: string, image: GeneratedImage, options: {
  policy: FetchPolicy, resolve?: Resolver, description?: ImageDescription,
}): Promise<StoredMedia> {
  const input = image.kind === 'base64' ? Buffer.from(image.data, 'base64') : await download(image.url, options.policy, options.resolve)
  if (!input.length || input.length > maxDownloadBytes) throw new MediaError('invalid_image', 'Ảnh trả về rỗng hoặc quá lớn.')
  let output: { data: Buffer, info: OutputInfo }
  try {
    const source = sharp(input, { limitInputPixels: 64_000_000, failOn: 'error' })
    const { width, height } = (await source.metadata()).autoOrient
    // Lấy khung 16:9 lớn nhất vừa ảnh sau khi xoay theo EXIF, kể cả khi API trả ảnh vuông hoặc ảnh nhỏ.
    const unit = Math.floor(Math.min(maxImageWidth / 16, width / 16, height / 9))
    if (!unit) throw new MediaError('invalid_image', 'Ảnh trả về quá nhỏ để cắt khung 16:9.')
    output = await source.autoOrient()
      .resize({ width: unit * 16, height: unit * 9, fit: 'cover', position: sharp.strategy.attention, withoutEnlargement: true })
      .webp({ quality: 80 }).toBuffer({ resolveWithObject: true })
  } catch (error) {
    if (error instanceof MediaError) throw error
    throw new MediaError('invalid_image', 'Dữ liệu nhà cung cấp trả về không phải ảnh hợp lệ.')
  }
  const id = randomUUID()
  const filename = imageFileName(id, options.description ?? { slot: 1, articleSlug: '', alt: '' })
  const relative = namedMediaPath(filename)!
  const path = join(mediaDir, relative)
  await mkdir(dirname(path), { recursive: true })
  const file = await open(path, 'wx', 0o644)
  try {
    try { await file.writeFile(output.data) } finally { await file.close() }
    await db.insertInto('media_files').values({
      id, file_path: relative, width: output.info.width, height: output.info.height, byte_size: output.data.length,
    }).execute()
  } catch (error) {
    await unlink(path).catch(() => undefined)
    throw error
  }
  return { id, width: output.info.width, height: output.info.height, byteSize: output.data.length }
}
