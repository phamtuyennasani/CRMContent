'use server'

import { createHmac } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import {
  ApiError, AuthError, createJob, createJobs, maxInlineImages, previewConnection, ProviderError, sealOwnConnection, UserError, writingFields,
  type CreateOptions,
} from '@crm/core'
import { articleContext, writerOptions } from '@/server/articles'
import { aiContext } from '@/server/ai'
import { readProgress } from '@/server/progress'
import { readWritingLive } from '@/server/writing'
import { fitsInDay, gaps, maxBulk, maxPerDay, parseKeywords, spreadSchedule } from '@/components/articles/bulk'
import { isDay } from '@/components/articles/format'

function message(error: unknown) {
  if (error instanceof UserError || error instanceof AuthError || error instanceof ProviderError || error instanceof ApiError) return error.message
  throw error
}

/** Ảnh đại diện và ảnh trong bài; có ảnh trong bài thì tối thiểu 1 ảnh. */
function imageChoice(form: FormData) {
  const cover = form.has('imageCover')
  const inline = form.has('imageInline')
  const count = inline ? Number(form.get('inlineImages')) : 0
  if (inline && !(Number.isInteger(count) && count >= 1 && count <= maxInlineImages)) {
    throw new UserError('invalid_input', `Số ảnh trong bài từ 1 đến ${maxInlineImages}.`)
  }
  return cover || inline ? { generateImages: true, images: { cover, inline: count } } : { generateImages: false }
}

function schedule(value: string) {
  if (!value) return null
  const at = new Date(value + ':00+07:00')
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value) || !isDay(value.slice(0, 10)) || !Number.isFinite(at.getTime())) {
    throw new UserError('invalid_input', 'Giờ hẹn không hợp lệ.')
  }
  return at
}

export async function getQuote(customer: string, when: string, length: number, model: string) {
  const ctx = await articleContext()
  try {
    if (ctx.actor.mode !== 'company' || typeof customer !== 'string' || !Number.isFinite(length)) throw new UserError('invalid_input', 'Không thể tính hạn mức.')
    return { options: await writerOptions(ctx, customer, schedule(when) ?? new Date(), length, model) }
  } catch (error) { return { error: message(error) } }
}

/** Modal tạo bài hỏi lại tiến độ mỗi vài giây. */
export async function getProgress(id: string) {
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) throw new UserError('invalid_input', 'Mã bài không hợp lệ.')
  return readProgress(await articleContext(), id)
}

/** Trang chi tiết bài chưa xong hỏi lại mỗi vài giây. */
export async function getWritingLive(id: string) {
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) throw new UserError('invalid_input', 'Mã bài không hợp lệ.')
  return readWritingLive(await articleContext(), id)
}

export async function checkKey(baseUrl: string, apiKey: string) {
  const { env, session } = await articleContext()
  try {
    const models = await previewConnection(await aiContext(), env.mode, session.userId, { baseUrl, apiKey })
    return { models }
  } catch (error) { return { error: message(error) } }
}

/** Một bài: trả id. Nhiều bài (form có ô bulk): tạo được hết hoặc không bài nào, trả count. */
export async function submitArticle(form: FormData): Promise<{ id?: string, count?: number, error?: string, reused?: boolean }> {
  const { db, actor, env, companyAdmin } = await articleContext()
  const field = (key: string) => String(form.get(key) ?? '')
  try {
    const siteId = field('site')
    const source = field('source')
    const model = field('model')
    const site = await db.selectFrom('sites').innerJoin('customers as c', 'sites.customer_id', 'c.id')
      .select(['sites.customer_id', 'c.key_mode']).where('sites.id', '=', siteId)
      .where('sites.customer_id', '=', actor.customerId || field('customer')).executeTakeFirst()
    if (!site) throw new UserError('not_found', 'Chọn website của khách hàng.')
    if (!model) throw new UserError('invalid_input', 'Chọn model viết bài.')
    if (!field('request')) throw new UserError('invalid_input', 'Thiếu mã yêu cầu. Hãy tải lại trang.')
    if (source !== 'service' && (env.mode !== 'company' || (companyAdmin && (source !== 'once' || site.key_mode !== 'own')))) {
      throw new UserError('not_allowed', 'Không thể sử dụng key riêng của khách hàng.')
    }
    const rawImageSource = form.has('imageCover') || form.has('imageInline') ? field('imageSource') : ''
    const imageSource: 'service' | 'own' | null = rawImageSource === 'service' || rawImageSource === 'own' ? rawImageSource : null
    if (rawImageSource && (!imageSource || (imageSource === 'own' && (env.mode !== 'company' || companyAdmin)))) {
      throw new UserError('not_allowed', 'Không thể sử dụng key ảnh riêng của khách hàng.')
    }
    const options: CreateOptions = { useResearch: form.has('research'), publishAt: field('timing') === 'publish' }
    const list = form.has('bulk') ? parseKeywords(field('keywords')) : null
    if (list && !list.keywords.length) throw new UserError('invalid_input', 'Nhập ít nhất một từ khóa, mỗi dòng một từ khóa.')
    if (list && list.keywords.length > maxBulk) throw new UserError('invalid_input', `Tối đa ${maxBulk} từ khóa mỗi lần.`)
    if (companyAdmin && field('analysis') && !list) options.keywordAnalysisId = field('analysis')
    const content = {
      keyword: list ? list.keywords[0]! : field('keyword'), tone: field('tone'), style: field('style'), length: Number(field('length')),
      instructions: field('instructions'), locale: field('locale'),
    }
    if (content.instructions.length > 4000) throw new UserError('invalid_input', 'Hướng dẫn thêm tối đa 4.000 ký tự.')
    if (source === 'once') {
      const parsed = writingFields.safeParse({ ...content, model, base_url: field('baseUrl'), api_key: field('apiKey') })
      if (!parsed.success) throw new UserError('invalid_input', 'Kiểm tra lại nội dung và thông tin API key riêng.')
      options.ownConnection = { sealed: sealOwnConnection(parsed.data, env.encryptionKey), model }
    } else if (source !== 'service' && source !== 'saved') throw new UserError('invalid_input', 'Chọn nguồn thanh toán.')
    if (env.mode === 'company') {
      // Key viết riêng vẫn có thể giữ Credit hoặc lượt ảnh của công ty.
      options.expectedBilling = {
        articles: source === 'service' && field('plan') === 'articles',
        creditHold: form.has('hold') ? Number(field('hold')) : null,
        creditValueVnd: form.has('rate') ? Number(field('rate')) : null,
        imageQuota: Number(field('heldImages')),
      }
      if (imageSource === 'own') options.expectedModels = { image: field('ownImageModel') }
    }
    const input = {
      ...content, siteId, clientRequestId: field('request'), autoDeliver: form.has('auto'), scheduleAt: schedule(field('when')),
      key: source === 'service' ? { source: 'service' as const, model } : { source: 'own' as const, connectionId: model },
      ...imageChoice(form), ...(field('image') && imageSource === 'service' ? { imageModel: field('image') } : {}),
      ...(imageSource ? { imageSource } : {}),
      ...(field('extra') === 'off' ? { useExtraCredits: false } : {}),
    }
    if (field('scheduled') && !input.scheduleAt) throw new UserError('invalid_input', 'Chọn ngày giờ hẹn.')
    if (list) {
      const perDay = Number(field('perDay'))
      const gap = Number(field('gap'))
      if (input.scheduleAt && !(Number.isInteger(perDay) && perDay >= 1 && perDay <= maxPerDay && gaps.includes(gap) && fitsInDay(perDay, gap))) {
        throw new UserError('invalid_input', 'Số bài mỗi ngày hoặc khoảng cách giữa các bài không hợp lệ.')
      }
      const times = input.scheduleAt ? spreadSchedule(input.scheduleAt, list.keywords.length, perDay, gap) : null
      // Mỗi bài một mã riêng lấy từ mã của form: bấm lại cùng danh sách thì không tạo bài trùng.
      const inputs = list.keywords.map((keyword, index) => ({ ...input, keyword, clientRequestId: `${input.clientRequestId}:${index + 1}`, scheduleAt: times?.[index] ?? null }))
      options.requestHash = createHmac('sha256', env.encryptionKey)
        .update(JSON.stringify([inputs, options.useResearch, options.publishAt, source, field('baseUrl'), field('apiKey')])).digest('hex')
      const created = await createJobs(db, actor, inputs, new Date(), options)
      revalidatePath('/bai-viet')
      revalidatePath('/')
      revalidatePath('/lich')
      return { count: created.length }
    }
    options.requestHash = createHmac('sha256', env.encryptionKey)
      .update(JSON.stringify([input, options.useResearch, options.publishAt, source, field('baseUrl'), field('apiKey'),
        ...(options.keywordAnalysisId ? [options.keywordAnalysisId] : [])])).digest('hex')
    const created = await createJob(db, actor, input, new Date(), options)
    revalidatePath('/bai-viet')
    revalidatePath('/')
    revalidatePath('/lich')
    return { id: created.jobId }
  } catch (error) {
    // Mã yêu cầu đã dùng cho một bài khác (ví dụ nháp khôi phục sau khi bài trước đã tạo): form đổi mã và gửi lại.
    const reused = error instanceof UserError && (error.details as { reason?: string } | undefined)?.reason === 'request_reused'
    return { error: message(error), ...(reused ? { reused: true } : {}) }
  }
}
