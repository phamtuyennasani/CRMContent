'use server'

import { createHmac } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import {
  ApiError, AuthError, createJob, previewConnection, ProviderError, sealOwnConnection, UserError, writingFields,
  type CreateOptions,
} from '@crm/core'
import { articleContext, writerOptions } from '@/server/articles'
import { aiContext } from '@/server/ai'
import { isDay } from '@/components/articles/format'

function message(error: unknown) {
  if (error instanceof UserError || error instanceof AuthError || error instanceof ProviderError || error instanceof ApiError) return error.message
  throw error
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

export async function checkKey(baseUrl: string, apiKey: string) {
  const { env, session } = await articleContext()
  try {
    const models = await previewConnection(await aiContext(), env.mode, session.userId, { baseUrl, apiKey })
    return { models }
  } catch (error) { return { error: message(error) } }
}

export async function submitArticle(form: FormData) {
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
    const options: CreateOptions = { useResearch: form.has('research'), publishAt: field('timing') === 'publish' }
    if (companyAdmin && field('analysis')) options.keywordAnalysisId = field('analysis')
    const content = {
      keyword: field('keyword'), tone: field('tone'), style: field('style'), length: Number(field('length')),
      instructions: field('instructions'), locale: field('locale'),
    }
    if (content.instructions.length > 4000) throw new UserError('invalid_input', 'Hướng dẫn thêm tối đa 4.000 ký tự.')
    if (source === 'once') {
      const parsed = writingFields.safeParse({ ...content, model, base_url: field('baseUrl'), api_key: field('apiKey') })
      if (!parsed.success) throw new UserError('invalid_input', 'Kiểm tra lại nội dung và thông tin API key riêng.')
      options.ownConnection = { sealed: sealOwnConnection(parsed.data, env.encryptionKey), model }
    } else if (source === 'service') {
      if (field('plan') === 'credits') options.expectedQuota = {
        mode: 'credits', creditValueVnd: Number(field('rate')), creditHold: Number(field('hold')),
      }
      if (field('plan') === 'articles') options.expectedQuota = { mode: 'articles' }
    } else if (source !== 'saved') throw new UserError('invalid_input', 'Chọn nguồn thanh toán.')
    const input = {
      ...content, siteId, clientRequestId: field('request'), autoDeliver: form.has('auto'), scheduleAt: schedule(field('when')),
      key: source === 'service' ? { source: 'service' as const, model } : { source: 'own' as const, connectionId: model },
      generateImages: form.has('images'), ...(field('image') && source === 'service' ? { imageModel: field('image') } : {}),
    }
    if (field('scheduled') && !input.scheduleAt) throw new UserError('invalid_input', 'Chọn ngày giờ hẹn.')
    options.requestHash = createHmac('sha256', env.encryptionKey)
      .update(JSON.stringify([input, options.useResearch, options.publishAt, source, field('baseUrl'), field('apiKey'),
        ...(options.keywordAnalysisId ? [options.keywordAnalysisId] : [])])).digest('hex')
    const created = await createJob(db, actor, input, new Date(), options)
    revalidatePath('/bai-viet')
    revalidatePath('/')
    revalidatePath('/lich')
    return { id: created.jobId }
  } catch (error) { return { error: message(error) } }
}
