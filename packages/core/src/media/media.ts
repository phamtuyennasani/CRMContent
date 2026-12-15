import { randomUUID } from 'node:crypto'
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import sharp, { type OutputInfo } from 'sharp'
import type { Database } from '@crm/db'
import type { GeneratedImage } from '../ai/openai.ts'
import { NetworkError, publicFetch, type FetchPolicy, type Resolver } from '../ai/public-fetch.ts'

/** Ảnh lưu trên đĩa ở MEDIA_DIR dạng WebP, rộng tối đa 1.600px, đã bỏ thông tin ẩn (EXIF, vị trí). */
export const maxImageWidth = 1600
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
    output = await sharp(input, { limitInputPixels: 64_000_000, failOn: 'error' }).rotate()
      .resize({ width: maxImageWidth, withoutEnlargement: true }).webp({ quality: 82 }).toBuffer({ resolveWithObject: true })
  } catch {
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
