import { randomUUID } from 'node:crypto'
import { mkdir, open, readFile, realpath, unlink } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import sharp, { type OutputInfo } from 'sharp'
import type { Database } from '@crm/db'
import type { GeneratedImage } from '../ai/openai.ts'
import { NetworkError, publicFetch, type FetchPolicy, type Resolver } from '../ai/public-fetch.ts'
import { imageFileName, legacyMediaId, namedMediaPath, storedImageName, type ImageDescription } from './image-name.ts'
import { maxImageWidth } from './image-size.ts'
import { applyOverlay, type ImageOverlay } from './overlay.ts'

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

/** Đường dẫn thật của một tệp trong MEDIA_DIR. null khi đường dẫn lưu trong DB không hợp lệ hoặc trỏ ra ngoài thư mục. */
async function mediaPath(mediaDir: string, stored: string): Promise<string | null> {
  // Chấp nhận cả hai kiểu dấu phân cách khi chuyển dữ liệu giữa Windows và Linux.
  const parts = stored.split(/[\\/]/)
  if (parts.some(p => !p || p === '.' || p === '..' || p.includes(':'))) return null
  const root = await realpath(mediaDir)
  const path = await realpath(join(root, ...parts))
  const local = relative(root, path)
  return isAbsolute(local) || local === '..' || local.startsWith('..' + sep) ? null : path
}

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
  try {
    const path = await mediaPath(mediaDir, row.file_path)
    if (!path) return null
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
    // Đọc hết rồi đóng tệp ngay, không phát dạng stream. Stream chỉ đóng tệp khi bên nhận đọc hết hoặc hủy;
    // phản hồi bị bỏ dở để lại FileHandle cho bộ dọn rác, và từ Node 26 đó là lỗi làm dừng tiến trình.
    const body = await file.readFile()
    if (body.length !== size) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } })
    return new Response(body, { headers })
  } finally { await file.close() }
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

async function writeNew(path: string, data: Buffer) {
  await mkdir(dirname(path), { recursive: true })
  const file = await open(path, 'wx', 0o644)
  try { await file.writeFile(data) } finally { await file.close() }
}

/**
 * Tạo tệp độc quyền, chỉ công khai qua media_files sau khi ghi xong và đóng tệp.
 * Ảnh đã đóng logo/khung giữ thêm bản gốc: `write` là dữ liệu cần ghi mới cạnh ảnh, `path` là tệp gốc đã có trên đĩa.
 * Bản gốc không đăng ký trong file_path nên /media không phát.
 */
async function saveWebp(db: Database, mediaDir: string, image: {
  data: Buffer, width: number, height: number, description?: ImageDescription | undefined, original?: { write: Buffer } | { path: string } | undefined,
}): Promise<StoredMedia> {
  const id = randomUUID()
  const filename = imageFileName(id, image.description ?? { slot: 1, articleSlug: '', alt: '' })
  const stored = namedMediaPath(filename)!
  const originalPath = !image.original ? null : 'path' in image.original ? image.original.path : stored.replace(/\.webp$/, '.orig.webp')
  const created: string[] = []
  try {
    const path = join(mediaDir, stored)
    await writeNew(path, image.data)
    created.push(path)
    if (image.original && 'write' in image.original) {
      const original = join(mediaDir, originalPath!)
      await writeNew(original, image.original.write)
      created.push(original)
    }
    await db.insertInto('media_files').values({
      id, file_path: stored, original_path: originalPath, width: image.width, height: image.height, byte_size: image.data.length,
    }).execute()
  } catch (error) {
    await Promise.all(created.map(path => unlink(path).catch(() => undefined)))
    throw error
  }
  return { id, width: image.width, height: image.height, byteSize: image.data.length }
}

/** Cắt ảnh nhà cung cấp trả về thành 16:9, đóng logo hoặc lồng khung của website nếu có, rồi lưu WebP. */
export async function storeImage(db: Database, mediaDir: string, image: GeneratedImage, options: {
  policy: FetchPolicy, resolve?: Resolver, description?: ImageDescription, overlay?: ImageOverlay | null,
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
  // Ảnh đã trả tiền: ghép lỗi thì vẫn lưu bản chưa đóng, người dùng đóng lại sau từ trang bài viết.
  const stamped = options.overlay ? await applyOverlay(output.data, options.overlay).catch(() => null) : null
  return saveWebp(db, mediaDir, {
    data: stamped ?? output.data, width: output.info.width, height: output.info.height, description: options.description,
    original: stamped ? { write: output.data } : undefined,
  })
}

/**
 * Đóng lại logo/khung hiện tại của website lên một ảnh đã lưu, lấy từ bản gốc nên không phải tạo ảnh mới.
 * URL ảnh là bất biến nên kết quả là tệp và URL mới; tệp cũ vẫn phát để website đã nhận bài không mất ảnh.
 * Trả null khi ảnh đang là bản gốc và không có gì để đóng.
 */
export async function restampImage(db: Database, mediaDir: string, mediaId: string, overlay: ImageOverlay | null, description?: ImageDescription): Promise<StoredMedia | null> {
  const row = await db.selectFrom('media_files').select(['file_path', 'original_path', 'width', 'height'])
    .where('id', '=', mediaId).where('mime_type', '=', 'image/webp').executeTakeFirst()
  if (!row) throw new MediaError('invalid_image', 'Không tìm thấy tệp ảnh.')
  if (!overlay && !row.original_path) return null
  const source = row.original_path ?? row.file_path
  let original: Buffer
  try {
    const path = await mediaPath(mediaDir, source)
    if (!path) throw new Error('outside media directory')
    original = await readFile(path)
  } catch {
    throw new MediaError('invalid_image', 'Không đọc được bản gốc của ảnh trên máy chủ.')
  }
  let data = original
  if (overlay) {
    try { data = await applyOverlay(original, overlay) } catch {
      throw new MediaError('invalid_image', 'Không đóng được logo hoặc khung lên ảnh này.')
    }
  }
  return saveWebp(db, mediaDir, {
    data, width: row.width, height: row.height, description, original: overlay ? { path: source } : undefined,
  })
}
