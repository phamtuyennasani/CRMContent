import { slugify } from '../writing/seo.ts'

const maxSlugLength = 60
const namedWebp = /^[a-z0-9]+(?:-[a-z0-9]+)*-([a-f0-9]{12})\.webp$/
const legacyWebp = /^([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})\.webp$/

function imageSlug(text: string) {
  const slug = slugify(text.replace(/\.(webp|png|jpe?g|avif)\s*$/i, '')).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  if (slug.length <= maxSlugLength) return slug
  const end = slug.lastIndexOf('-', maxSlugLength)
  return slug.slice(0, end > 0 ? end : maxSlugLength)
}

export interface ImageDescription {
  slot: number
  articleSlug: string
  alt: string
  subject?: string
}

/** Tên ảnh do CRM quyết định. AI chỉ gợi ý cụm từ mô tả cảnh, không cung cấp đường dẫn. */
export function imageFileName(id: string, { slot, articleSlug, alt, subject }: ImageDescription) {
  const topic = imageSlug(articleSlug)
  const scene = (subject && !/[\\/<>]/.test(subject) && imageSlug(subject)) || imageSlug(alt)
  const name = slot === 0 ? topic || scene || 'anh-dai-dien' : scene || topic || 'anh-minh-hoa'
  const filename = name + '-' + id.slice(-12) + '.webp'
  return legacyWebp.test(filename) ? 'anh-' + filename : filename
}

export function legacyMediaId(filename: string) {
  return legacyWebp.exec(filename)?.[1]
}

/** Chia theo hai ký tự ngẫu nhiên để tra đúng chỉ mục file_path từ URL, kể cả sau khi xóa bài. */
export function namedMediaPath(filename: string) {
  if (filename.length > maxSlugLength + 18) return null
  const suffix = namedWebp.exec(filename)?.[1]
  return suffix ? suffix.slice(0, 2) + '/' + filename : null
}

export function storedImageName(id: string, path: string) {
  const filename = path.split(/[\\/]/).at(-1)!
  if (filename === id + '.webp') return filename
  return namedMediaPath(filename) === path && filename.endsWith('-' + id.slice(-12) + '.webp') ? filename : null
}
