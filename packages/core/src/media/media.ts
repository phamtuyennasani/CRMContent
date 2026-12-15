import { randomUUID } from 'node:crypto'
import { mkdir, open, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import sharp, { type OutputInfo } from 'sharp'
import type { Database } from '@crm/db'
import type { GeneratedImage } from '../ai/openai.ts'
import { NetworkError, publicFetch, type FetchPolicy, type Resolver } from '../ai/public-fetch.ts'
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
export const mediaUrl = (publicUrl: string, id: string) => `${publicUrl.replace(/\/$/, '')}/media/${id}.webp`
export const mediaPrefix = (publicUrl: string) => `${publicUrl.replace(/\/$/, '')}/media/`

/** URL bất biến, kể cả sau khi xóa bài. Chỉ phát file WebP đã đăng ký trong media_files. */
export async function serveImage(db: Database, mediaDir: string, filename: string, request: Request): Promise<Response> {
  const missing = () => new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } })
  const id = /^([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})\.webp$/.exec(filename)?.[1]
  if (!id) return missing()
  const row = await db.selectFrom('media_files').select(['file_path', 'byte_size'])
    .where('id', '=', id).where('mime_type', '=', 'image/webp').executeTakeFirst()
  if (!row) return missing()
  // Chấp nhận cả hai kiểu dấu phân cách khi chuyển dữ liệu giữa Windows và Linux.
  const parts = row.file_path.split(/[\\/]/)
  if (parts.at(-1) !== filename || parts.some(p => !p || p === '.' || p === '..' || p.includes(':'))) return missing()
  try {
    const root = await realpath(mediaDir)
    const path = await realpath(join(root, ...parts))
    const local = relative(root, path)
    if (isAbsolute(local) || local === '..' || local.startsWith('..' + sep)) return missing()
    const file = await open(path, 'r')
    let streaming = false
    try {
      const stat = await file.stat()
      if (!stat.isFile() || stat.size !== row.byte_size) return missing()
      const etag = '"' + id + '"'
      const headers = new Headers({
        'Content-Type': 'image/webp', 'Content-Length': String(stat.size), ETag: etag,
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
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '')) return missing()
    throw error
  }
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

/** Chuyển sang WebP và lưu. Ghi file tạm rồi đổi tên, nên không bao giờ có file dở. */
export async function storeImage(db: Database, mediaDir: string, image: GeneratedImage, options: { policy: FetchPolicy, resolve?: Resolver }): Promise<StoredMedia> {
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
  const now = new Date()
  const relative = join(String(now.getUTCFullYear()), String(now.getUTCMonth() + 1).padStart(2, '0'), `${id}.webp`)
  const path = join(mediaDir, relative)
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.tmp`
  await writeFile(temporary, output.data, { mode: 0o644 })
  await rename(temporary, path)
  try {
    await db.insertInto('media_files').values({
      id, file_path: relative, width: output.info.width, height: output.info.height, byte_size: output.data.length,
    }).execute()
  } catch (error) {
    await unlink(path).catch(() => undefined)
    throw error
  }
  return { id, width: output.info.width, height: output.info.height, byteSize: output.data.length }
}
