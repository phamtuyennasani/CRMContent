'use server'

import { revalidatePath } from 'next/cache'
import { cancelImageRegeneration, editArticle, regenerateImage, removeImage, restampImages, restoreImage, restoreRevision, updateImageAlt, UserError, type ArticleEdit } from '@crm/core'
import { articleContext } from '@/server/articles'

export type ImageChange =
  | { kind: 'regenerate', prompt: string }
  | { kind: 'cancel' }
  | { kind: 'alt', alt: string }
  | { kind: 'remove' }
  | { kind: 'restore' }

/** Sửa một ảnh của bài đã viết xong. Trả lỗi dạng chữ để hiện ngay trên thẻ ảnh. */
export async function changeImage(jobId: string, imageId: string, change: ImageChange): Promise<{ error?: string, held?: string | null }> {
  const { db, actor } = await articleContext()
  if (typeof jobId !== 'string' || typeof imageId !== 'string' || jobId.length > 64 || imageId.length > 64 || !change || typeof change !== 'object') {
    return { error: 'Yêu cầu không hợp lệ.' }
  }
  try {
    let held: string | null | undefined
    if (change.kind === 'regenerate') held = (await regenerateImage(db, actor, jobId, imageId, String(change.prompt ?? ''))).held
    else if (change.kind === 'cancel') await cancelImageRegeneration(db, actor, jobId, imageId)
    else if (change.kind === 'alt') await updateImageAlt(db, actor, jobId, imageId, String(change.alt ?? ''))
    else if (change.kind === 'remove') await removeImage(db, actor, jobId, imageId)
    else if (change.kind === 'restore') await restoreImage(db, actor, jobId, imageId)
    else return { error: 'Thao tác không hợp lệ.' }
    revalidatePath('/bai-viet/' + jobId)
    return held === undefined ? {} : { held }
  } catch (error) {
    if (error instanceof UserError) return { error: error.message }
    throw error
  }
}

/** Đóng lại logo hoặc khung đang cài của website lên các ảnh của bài, lấy từ bản gốc đã lưu. */
export async function restampAction(jobId: string): Promise<{ error?: string, changed?: number }> {
  const { db, actor, env } = await articleContext()
  if (typeof jobId !== 'string' || jobId.length > 64) return { error: 'Yêu cầu không hợp lệ.' }
  try {
    const changed = await restampImages(db, env.mediaDir, actor, jobId)
    revalidatePath('/bai-viet/' + jobId)
    return { changed }
  } catch (error) {
    if (error instanceof UserError) return { error: error.message }
    throw error
  }
}

const validId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 64

/** Lưu bài sửa tay. Lỗi trả dạng chữ để hiện ngay trong khung sửa, nội dung đang gõ không mất. */
export async function saveArticle(jobId: string, input: ArticleEdit & { version: string }): Promise<{ error?: string, changed?: boolean }> {
  const { db, actor, session } = await articleContext()
  if (!validId(jobId) || !input || typeof input !== 'object' || typeof input.version !== 'string') return { error: 'Yêu cầu không hợp lệ.' }
  try {
    const { changed } = await editArticle(db, actor, jobId, input, session.userId)
    revalidatePath('/bai-viet/' + jobId)
    revalidatePath('/bai-viet')
    return { changed }
  } catch (error) {
    if (error instanceof UserError) return { error: error.message }
    throw error
  }
}

/** Đưa bài về một bản trước. Bản hiện tại được giữ lại, nên khôi phục nhầm vẫn quay lại được. */
export async function restoreArticle(jobId: string, revisionId: string): Promise<{ error?: string }> {
  const { db, actor, session } = await articleContext()
  if (!validId(jobId) || !validId(revisionId)) return { error: 'Yêu cầu không hợp lệ.' }
  try {
    await restoreRevision(db, actor, jobId, revisionId, session.userId)
    revalidatePath('/bai-viet/' + jobId)
    revalidatePath('/bai-viet')
    return {}
  } catch (error) {
    if (error instanceof UserError) return { error: error.message }
    throw error
  }
}
