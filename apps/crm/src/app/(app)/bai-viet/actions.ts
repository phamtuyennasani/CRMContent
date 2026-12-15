'use server'

import { revalidatePath } from 'next/cache'
import {
  ApiError, AuthError, cancelJob, cancelPublication, deleteJob, getJob, mediaPrefix, ProviderError,
  rewriteJob, sanitizeArticleContent, sendArticle, UserError,
} from '@crm/core'
import { articleContext, jobQuery, pendingCredit } from '@/server/articles'

export type Operation = 'cancel' | 'unpublish' | 'rewrite' | 'delete' | 'send' | 'retry' | 'copy'
type Result = { completed: string[], errors: string[], html?: string, newId?: string }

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
      } else if (operation === 'delete') {
        const row = await jobQuery(ctx, {}).select(['d.status', pendingCredit.as('unsettled')]).where('j.id', '=', id).executeTakeFirst()
        if (row?.status === 'sending' || row?.status === 'pending') throw new UserError('conflict', 'Hãy đợi giao xong hoặc hủy đăng trước khi xóa.')
        if (Number(row?.unsettled) === 1) throw new UserError('conflict', 'Bài còn Credit chờ đối soát.')
        await deleteJob(db, actor, id)
      } else if (operation === 'rewrite') {
        const original = await jobQuery(ctx, {}).select(['j.key_mode', 'j.generate_images']).where('j.id', '=', id).executeTakeFirst()
        if (original?.key_mode === 'own' && actor.role !== 'customer') {
          throw new UserError('not_allowed', 'Chỉ khách hàng được dùng lại key riêng đã lưu. Hãy tạo bài mới bằng key của bạn.')
        }
        const instructions = String(form.get('instructions') ?? '').trim()
        if (instructions.length > 4000) throw new UserError('invalid_input', 'Hướng dẫn viết lại tối đa 4.000 ký tự.')
        const created = await rewriteJob(db, actor, id, {
          autoDeliver: false, ...(instructions && { instructions }),
          generateImages: Boolean(original?.generate_images && form.has('images')),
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
