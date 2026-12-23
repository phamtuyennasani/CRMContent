'use server'

import { revalidatePath } from 'next/cache'
import { cancelPublication, getDelivery, routes, sendArticle, UserError } from '@crm/core'
import { deliveryContext } from '@/server/deliveries'
import { actionError } from '@/server/providers'
import type { Result } from '@/components/providers/use-operation'

export async function changeDelivery(id: string, action: 'retry' | 'cancel'): Promise<Result<string>> {
  const { db, actor } = await deliveryContext()
  try {
    const item = await getDelivery(db, actor, id)
    if (item.event === 'article.updated') throw new UserError('conflict', 'Mở bài viết rồi bấm Gửi bản cập nhật để gửi lại.')
    if (item.event !== 'article.ready') throw new UserError('conflict', 'Không thể thay đổi lượt báo lỗi viết.')
    if (action === 'retry' && item.status === 'failed') {
      const result = await sendArticle(db, actor, item.jobId, { retry: true })
      if (!result.changed) throw new UserError('conflict', 'Trạng thái lượt giao đã thay đổi. Tải lại trang để kiểm tra.')
    } else if (action === 'cancel' && item.status === 'pending' && !item.attemptCount && !item.attempts.length) {
      await cancelPublication(db, actor, item.jobId)
    } else {
      throw new UserError('conflict', 'Không thể thực hiện thao tác này với trạng thái hiện tại.')
    }
    revalidatePath(routes.deliveries)
    revalidatePath(routes.articles + '/' + item.jobId)
    return { value: action === 'retry' ? 'Đã đưa bài vào hàng đợi gửi lại.' : 'Đã hủy lịch đăng và xóa lượt giao chưa gửi.' }
  } catch (error) {
    return { error: actionError(error) }
  }
}
