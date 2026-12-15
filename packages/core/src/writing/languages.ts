import { z } from 'zod'

/** Website nhiều ngôn ngữ: một ngôn ngữ gốc và tối đa 10 ngôn ngữ đích (giữ nguyên quy tắc bản cũ). */
export interface LanguageConfig {
  source: string
  targets: string[]
}

/** Mã BCP 47 chuẩn hóa (en, vi, en-US, zh-Hant), không nhận mã không chỉ ngôn ngữ cụ thể. */
export function languageTag(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,3}$/i.test(value)) {
    throw new Error('Mã ngôn ngữ không hợp lệ. Dùng mã như en, vi, en-US hoặc zh-Hant.')
  }
  const locale = Intl.getCanonicalLocales(value)[0]
  if (!locale || /^(und|zxx)(-|$)/i.test(locale)) throw new Error('Cần một ngôn ngữ nội dung cụ thể.')
  return locale
}

export function languageConfig(value: unknown): LanguageConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Cần cấu hình languages.source và languages.targets.')
  const input = value as Record<string, unknown>
  if (Object.keys(input).some(key => !['source', 'targets'].includes(key)) || !Array.isArray(input.targets) || input.targets.length > 10) {
    throw new Error('Cấu hình ngôn ngữ chỉ gồm source và tối đa 10 targets.')
  }
  const source = languageTag(input.source)
  const targets = input.targets.map(languageTag)
  if (new Set([source, ...targets]).size !== targets.length + 1) throw new Error('Ngôn ngữ gốc và các ngôn ngữ đích không được trùng nhau.')
  return { source, targets }
}

export const languageConfigSchema = z.unknown().transform((value, ctx) => {
  try { return languageConfig(value) } catch (error) { ctx.addIssue({ code: 'custom', message: (error as Error).message }); return z.NEVER }
})
export const localeSchema = z.string().transform((value, ctx) => {
  try { return languageTag(value) } catch (error) { ctx.addIssue({ code: 'custom', message: (error as Error).message }); return z.NEVER }
})

/** Bản gốc đã được duyệt trên website, gửi kèm để dịch. */
export const translationSourceSchema = z.object({
  Title: z.string().trim().min(1).max(350),
  SeoTitle: z.string().trim().min(1).max(350).optional(),
  Content: z.string().trim().min(1).max(120_000),
  Desc: z.string().max(1_000).optional(),
  Description: z.string().max(1_000).optional(),
  Keywords: z.array(z.string().trim().min(1).max(300)).max(50).optional(),
}).strict()
export type TranslationSource = z.infer<typeof translationSourceSchema>

/** Kiểm tra cặp languages, locale, translation_source như bản cũ. */
export function validateWritingLanguage(input: { languages?: LanguageConfig, locale?: string, translation_source?: TranslationSource }, rewrite = false): void {
  if (!input.languages) {
    if (input.locale || input.translation_source) throw new Error('Cần gửi languages cùng locale hoặc translation_source.')
    return
  }
  const locale = input.locale ?? input.languages.source
  if (![input.languages.source, ...input.languages.targets].includes(locale)) throw new Error('Ngôn ngữ viết phải thuộc danh sách ngôn ngữ của website.')
  if (locale === input.languages.source && input.translation_source) throw new Error('Bản gốc không nhận dữ liệu chuyển ngữ.')
  if (locale !== input.languages.source && !input.translation_source && !rewrite) throw new Error('Cần nội dung bản gốc đã duyệt để tạo bản dịch.')
}
