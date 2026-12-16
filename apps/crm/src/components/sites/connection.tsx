import type { ReactNode } from 'react'
import type { SiteDetail } from '@crm/core'
import { Check15 } from '@/components/icons'
import { Badge, Card, Meter, StatusBadge } from '@/components/ui'
import { dateTime, number } from '@/components/customers/format'
import { CatalogButton, ReceiverCodeButton, SecretButtons } from './controls'
import { SigningButton } from './signing-button'
import { SiteEditor } from './editor'
import styles from '@/app/(app)/website/sites.module.css'

function Step({ index, title, done, current, status, actions, optional, children }: {
  index: number, title: string, done: boolean, current?: boolean, status: string, actions: ReactNode, optional?: boolean, children: ReactNode
}) {
  return <Card className={styles.step} data-current={current} aria-current={current ? 'step' : undefined}>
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
  const next = !token.issued ? 1 : !signingKey.fingerprint ? 2 : webhook !== 'ready' ? 3 : null
  const ready = next === null
  const catalogLabel = { ok: `Đã đọc ${number(catalog.count)} trang`, error: 'Lỗi', not_configured: 'Chưa cấu hình', pending: 'Chưa kiểm tra' }
  return <div className={styles.columns}>
    <section className={styles.steps} aria-label="Các bước kết nối">
      <div className={styles.meter}>
        <Meter used={done} total={4} compact label="Bước kết nối" />
        <strong>{done}/4 bước</strong>
      </div>
      <Step index={1} current={next === 1} title="Cấp token" done={token.issued}
        status={!token.issued ? 'Chưa cấp' : token.prefix ? `Đã cấp · ${token.prefix}…` : 'Đã cấp'}
        actions={<SecretButtons kind="token" id={id} issued={token.issued} />}>
        <p>Widget và API của website dùng token để xác thực với CRM.</p>
        {token.issued && <small className={styles.warning}>Sau khi bạn xác nhận đổi token, token cũ ngừng hoạt động ngay.</small>}
      </Step>
      <Step index={2} current={next === 2} title="Khóa ký API" done={!!signingKey.fingerprint}
        status={fingerprint ? `Đã kích hoạt · SHA-256 ${fingerprint}…` : 'Chưa có'}
        actions={<SigningButton key={site.domain} id={id} domain={site.domain} {...signingKey} />}>
        <p>{fingerprint ? 'Máy chủ website dùng khóa riêng để ký yêu cầu API. CRM dùng khóa công khai để kiểm tra chữ ký.'
          : 'Tạo cặp khóa tại đây rồi tải khóa riêng về máy chủ website để ký yêu cầu API.'}</p>
      </Step>
      <Step index={3} current={next === 3} title="Nhận bài qua webhook" done={webhook === 'ready'}
        status={webhook === 'ready' ? 'Sẵn sàng' : webhook === 'missing_url' ? 'Thiếu URL' : 'Thiếu khóa'}
        actions={<><SiteEditor site={site} companyAdmin={companyAdmin} focus="webhook" /><SecretButtons kind="webhook" id={id} issued={connection.webhookSecret} />
          {connection.webhookSecret && <ReceiverCodeButton id={id} />}</>}>
        <p>Để nhận bài và hẹn giờ đăng, chọn “Code nhận bài” để lấy mã PHP có sẵn khóa. Đặt tệp lên website rồi nhập URL của tệp tại đây.</p>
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
          : 'Cấp token để dùng widget. Tạo khóa ký nếu máy chủ gọi API của CRM. Cấu hình webhook để nhận bài tự động.'}
      </Card>
      <Card title="Chức năng từng bước">
        <p><strong>Bước 1</strong> · Viết bài bằng widget trong trang quản trị website.</p>
        <p><strong>Bước 2</strong> · Gọi API từ máy chủ website.</p>
        <p><strong>Bước 3</strong> · Nhận bài và hẹn giờ đăng.</p>
        <p><strong>Bước 4</strong> · Chèn liên kết nội bộ nếu cần.</p>
      </Card>
    </aside>
  </div>
}
