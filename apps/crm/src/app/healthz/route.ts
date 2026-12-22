import { workerAlive } from '@crm/core'
import { runtime } from '@/server/runtime'

/**
 * Cho dịch vụ theo dõi bên ngoài và cho worker kiểm tra website. Không cần đăng nhập, chỉ trả hai trạng thái.
 * 200: CRM và worker đều chạy. 503: có phần đã dừng.
 */
export const dynamic = 'force-dynamic'

export async function GET() {
  let website = false
  let worker = false
  try {
    const { db } = await runtime()
    worker = await workerAlive(db)
    website = true
  } catch (error) {
    console.error('Kiểm tra /healthz không đọc được database', error)
  }
  return Response.json({ website, worker }, { status: website && worker ? 200 : 503, headers: { 'cache-control': 'no-store' } })
}
