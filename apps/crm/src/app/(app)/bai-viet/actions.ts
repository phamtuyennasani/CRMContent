'use server'

import { revalidatePath } from 'next/cache'
import {
  ApiError, AuthError, cancelJob, cancelPublication, deleteJob, getJob, mediaPrefix, ProviderError,
  quoteRewrite, rewriteJob, sanitizeArticleContent, sendArticle, sendUpdate, UserError,
} from '@crm/core'
import { articleContext } from '@/server/articles'

export type Operation = 'cancel' | 'unpublish' | 'rewrite' | 'refresh' | 'delete' | 'send' | 'retry' | 'update' | 'copy'
type Result = { completed: string[], errors: string[], html?: string, newId?: string }

/** refresh: làm mới bài đã đăng thay vì viết lại. Báo giá kèm mã bài trên website sẽ được ghi đè. */
export async function previewRewrite(id: string, images: boolean, refresh = false) {
  const { db, actor } = await articleContext()
  if (typeof id !== 'string' || !id || id.length > 64 || typeof images !== 'boolean' || typeof refresh !== 'boolean') return { error: 'Yêu cầu không hợp lệ.' }
  try {
    return { quote: await quoteRewrite(db, actor, id, images, undefined, refresh) }
  } catch (error) {
    if (error instanceof UserError || error instanceof AuthError || error instanceof ApiError || error instanceof ProviderError) return { error: error.message }
    throw error
  }
}

export async function manageArticles(operation: Operation, ids: string[], form: FormData): Promise<Result> {
  const ctx = await articleContext()
  const { db, actor, env } = ctx
  const result: Result = { completed: [], errors: [] }
  if (!Array.isArray(ids) || !ids.length || ids.length > 100 || ids.some(id => typeof id !== 'string' || !id || id.length > 64)
    || (ids.length > 1 && !['copy', 'send', 'delete'].includes(operation))) {
    return { ...result, errors: ['Chọn từ 1 đến 100 bài.'] }
  }
  const copies: string[] = []
  for (const id of new Set(ids)) {
    try {
      if (operation === 'cancel') await cancelJob(db, actor, id)
      else if (operation === 'unpublish') await cancelPublication(db, actor, id)
      else if (operation === 'send' || operation === 'retry') {
        const sent = await sendArticle(db, actor, id, { retry: operation === 'retry' })
        if (!sent.changed) throw new UserError('conflict', 'Bài đã có lượt giao. Mở chi tiết để xem trạng thái hoặc gửi lại.')
      } else if (operation === 'update') {
        await sendUpdate(db, actor, id)
      } else if (operation === 'delete') {
        await deleteJob(db, actor, id)
      } else if (operation === 'rewrite' || operation === 'refresh') {
        const refresh = operation === 'refresh'
        const generateImages = form.has('images')
        const quote = await quoteRewrite(db, actor, id, generateImages, undefined, refresh)
        if (form.get('quote') !== JSON.stringify(quote)) {
          throw new UserError('conflict', 'Hãy mở lại biểu mẫu để kiểm tra model và hạn mức trước khi xác nhận.')
        }
        const instructions = String(form.get('instructions') ?? '').trim()
        if (instructions.length > 4000) throw new UserError('invalid_input', 'Hướng dẫn tối đa 4.000 ký tự.')
        const created = await rewriteJob(db, actor, id, {
          autoDeliver: quote.canAutoDeliver && form.has('auto'), ...(instructions && { instructions }), ...(refresh && { refresh }),
          generateImages, expectedBilling: quote.billing, ...(quote.extra ? { useExtraCredits: form.has('extra') } : {}),
        })
        result.newId = created.jobId
      } else if (operation === 'copy') {
        const base = env.publicUrl.toString()
        const job = await getJob(db, actor, id, base)
        if (!job.article) throw new UserError('not_available', 'Bài chưa có nội dung để sao chép.')
        copies.push(sanitizeArticleContent(job.article.Content, { mediaPrefix: mediaPrefix(base) }))
      } else throw new UserError('invalid_input', 'Thao tác không hợp lệ.')
      result.completed.push(id)
    } catch (error) {
      if (!(error instanceof UserError || error instanceof AuthError || error instanceof ApiError || error instanceof ProviderError)) throw error
      result.errors.push((ids.length > 1 ? '#' + id.slice(0, 6) + ' · ' : '') + error.message)
    }
  }
  if (operation === 'copy') result.html = copies.join('\n\n')
  else if (result.completed.length) {
    revalidatePath('/bai-viet')
    revalidatePath('/lich')
    revalidatePath('/')
  }
  return result
}
