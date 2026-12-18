import { Card } from '@/components/ui'
import { siteOverlay } from '@/server/sites'
import { OverlayForm } from './overlay-form'
import styles from '@/app/(app)/website/sites.module.css'

/** Tab "Logo và khung ảnh" của website: tải logo, khung và chọn cách đóng cho từng loại ảnh. */
export async function ImageOverlay({ siteId }: { siteId: string }) {
  const { settings, previews } = await siteOverlay(siteId)
  return <div className={styles.columns}>
    <Card title="Logo và khung ảnh" description="CRM tự đóng lên ảnh của website này khi tạo ảnh.">
      <OverlayForm siteId={siteId} settings={settings} previews={previews} />
    </Card>
    <aside>
      <Card title="Cách hoạt động">
        <p><strong>Logo</strong> · Nằm ở góc trên bên trái, thu nhỏ theo cỡ ảnh.</p>
        <p><strong>Khung</strong> · Ảnh được cắt và co cho vừa vùng trong suốt của khung, nên dải dày của khung không che mất nội dung.</p>
        <p><strong>Áp dụng</strong> · Cho ảnh tạo sau khi lưu. Với bài đã có ảnh, mở bài, vào Hình ảnh rồi chọn “Đóng lại logo, khung”.</p>
        <p><strong>Bản gốc</strong> · CRM giữ ảnh chưa đóng, nên đổi logo hay khung không tốn tiền tạo ảnh mới.</p>
      </Card>
    </aside>
  </div>
}
