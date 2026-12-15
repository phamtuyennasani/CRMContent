import { z } from 'zod'

export const keywordMarkets = {
  VN: { name: 'Việt Nam', country: 'Vietnam', location: 2704 },
  US: { name: 'Hoa Kỳ', country: 'United States', location: 2840 },
  JP: { name: 'Nhật Bản', country: 'Japan', location: 2392 },
  KR: { name: 'Hàn Quốc', country: 'South Korea', location: 2410 },
  CN: { name: 'Trung Quốc', country: 'China', location: 2156 },
  LA: { name: 'Lào', country: 'Laos', location: 2418 },
  KH: { name: 'Campuchia', country: 'Cambodia', location: 2116 },
  RU: { name: 'Nga', country: 'Russia', location: 2643 },
}
export const keywordLanguages = {
  vi: { name: 'Tiếng Việt', source: 'Vietnamese' }, en: { name: 'Tiếng Anh', source: 'English' },
  ja: { name: 'Tiếng Nhật', source: 'Japanese' }, ko: { name: 'Tiếng Hàn', source: 'Korean' },
  'zh-CN': { name: 'Tiếng Trung giản thể', source: 'Chinese Simplified (China)' },
  lo: { name: 'Tiếng Lào', source: 'Lao' }, km: { name: 'Tiếng Khmer', source: 'Khmer' },
  ru: { name: 'Tiếng Nga', source: 'Russian' },
}
export const keywordKinds = {
  suggestions: 'Từ khóa liên quan', questions: 'Câu hỏi của người tìm', prepositions: 'Cụm từ mở rộng',
}
export type KeywordKind = keyof typeof keywordKinds
const keys = <T extends object>(o: T) => Object.keys(o) as (keyof T & string)[]
const text = (max: number) => z.string().trim().normalize().max(max)
export const keywordInput = z.object({
  requestId: z.uuid(), siteId: z.uuid(),
  seed: text(80).min(1).transform(s => s.replace(/\s+/gu, ' ')),
  country: z.enum(keys(keywordMarkets)), locale: z.enum(keys(keywordLanguages)),
  kinds: z.array(z.enum(keys(keywordKinds))).min(1).max(3).transform(kinds => keys(keywordKinds).filter(k => kinds.includes(k))),
  business: text(1500).default(''), audience: text(300).default(''), model: text(160).min(1).optional(),
}).strict()
export type KeywordInput = z.infer<typeof keywordInput>
export type KeywordRequest = KeywordInput & { maxAiCostVnd: number }
export type KeywordSource = 'free' | 'subscription'

export interface Candidate {
  keyword: string
  volume: number | null
  trend: number | null
  competition: number | null
  low: number | null
  high: number | null
}
export interface KeywordResult {
  candidates: Candidate[]
  warnings: string[]
}
export interface KeywordTopic {
  keyword: string
  related: string[]
  title: string
  intent: string
  reason: string
  angle: string
}
