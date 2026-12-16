import type { ReactNode } from 'react'
import type { SiteDetail } from '@crm/core'
import { Check15 } from '@/components/icons'
import { Badge, Card, Meter, StatusBadge } from '@/components/ui'
import { dateTime, number } from '@/components/customers/format'
import { CatalogButton, ReceiverCodeButton, SecretButtons, SigningButton } from './controls'
import { SiteEditor } from './editor'
import styles from '@/app/(app)/website/sites.module.css'

function Step({ index, title, done, status, actions, optional, children }: {
  index: number, title: string, done: boolean, status: string, actions: ReactNode, optional?: boolean, children: ReactNode
}) {
  return <Card className={styles.step}>
    <span className={styles.bullet} data-done={done} aria-label={`Bước ${index}`}>{done ? <Check15 /> : index}</span>
    <div>
      <header><h3>{title}</h3>{optional && <small>Tùy chọn</small>}
        {done ? <StatusBadge status="success">{status}</StatusBadge> : <Badge status={optional ? 'neutral' : 'attention'}>{status}</Badge>}
      </header>
      {children}
    </div>
    <div className={styles.actions}>{actions}</div>
  </Card>
}

export function Connection({ site, companyAdmin }: { site: SiteDetail, companyAdmin: boolean }) {
  const { id, connection } = site
  const { done, token, signingKey, webhook, catalog } = connection
  const fingerprint = signingKey.fingerprint?.toUpperCase().match(/../g)?.slice(0, 3).join(':')
  const ready = token.issued && !!signingKey.fingerprint && webhook === 'ready'
  const catalogLabel = { ok: `Đã đọc ${number(catalog.count)} trang`, error: 'Lỗi', not_configured: 'Chưa cấu hình', pending: 'Chưa kiểm tra' }
  return <div className={styles.columns}>
    <section className={styles.steps} aria-label="Các bước kết nối">
      <div className={styles.meter}>
        <Meter used={done} total={4} compact label="Bước kết nối" />
        <strong>{done}/4 bước</strong>
      </div>
      <Step index={1} title="Cấp token" done={token.issued}
        status={!token.issued ? 'Chưa cấp' : token.prefix ? `Đã cấp · ${token.prefix}…` : 'Đã cấp'}
        actions={<SecretButtons kind="token" id={id} issued={token.issued} />}>
        <p>Để widget và API của website xác thực với CRM.</p>
        {token.issued && <small className={styles.warning}>Đổi token làm token cũ ngừng hoạt động ngay. Hệ thống sẽ hỏi lại trước khi đổi.</small>}
      </Step>
      <Step index={2} title="Đăng ký khóa ký" done={!!signingKey.fingerprint}
        status={fingerprint ? `Đã đăng ký · SHA256:${fingerprint}…` : 'Chưa có'}
        actions={<SigningButton id={id} fingerprint={signingKey.fingerprint} />}>
        <p>Website ký mỗi yêu cầu bằng khóa riêng, CRM kiểm bằng khóa công khai bạn dán vào đây.</p>
      </Step>
      <Step index={3} title="Nhận bài qua webhook" done={webhook === 'ready'}
        status={webhook === 'ready' ? 'Sẵn sàng' : webhook === 'missing_url' ? 'Thiếu URL' : 'Thiếu khóa'}
        actions={<><SiteEditor site={site} companyAdmin={companyAdmin} focus="webhook" /><SecretButtons kind="webhook" id={id} issued={connection.webhookSecret} />
          {connection.webhookSecret && <ReceiverCodeButton id={id} />}</>}>
        <p>Cần để gửi bài và hẹn giờ đăng tự động. Bấm "Code nhận bài" để lấy code PHP đã gắn sẵn khóa, đặt lên website rồi khai báo URL của file ở đây.</p>
        {site.webhookUrl && <code className={styles.code}>{site.webhookUrl}</code>}
      </Step>
      <Step index={4} title="Danh mục liên kết nội bộ" optional done={catalog.state === 'ok'} status={catalogLabel[catalog.state]}
        actions={site.catalogUrl ? <CatalogButton id={id} /> : <SiteEditor site={site} companyAdmin={companyAdmin} focus="catalog" />}>
        <p>AI chèn liên kết tới các trang sẵn có trên website.</p>
        {catalog.error && <small className={styles.warning}>{catalog.error}{catalog.syncedAt && ` Dữ liệu cũ từ ${dateTime(catalog.syncedAt)} vẫn được giữ.`}</small>}
      </Step>
    </section>
    <aside>
      <Card className={styles.ready} title={ready ? 'Website đã sẵn sàng' : 'Hoàn tất kết nối'}>
        {ready ? 'Bài viết xong được gửi về tự động, hẹn giờ đăng hoạt động. Bạn có thể bật widget cho biên tập viên.'
          : 'Cấp token để dùng widget. Hoàn tất ba bước đầu để gửi bài và hẹn giờ đăng tự động.'}
      </Card>
      <Card title="Bước nào dùng cho việc gì?">
        <p><strong>Bước 1:</strong> widget viết bài ngay trong trang quản trị website.</p>
        <p><strong>Bước 2:</strong> API máy chủ website gọi CRM.</p>
        <p><strong>Bước 3:</strong> gửi bài và hẹn giờ đăng.</p>
        <p><strong>Bước 4:</strong> liên kết nội bộ, không bắt buộc.</p>
      </Card>
    </aside>
  </div>
}
