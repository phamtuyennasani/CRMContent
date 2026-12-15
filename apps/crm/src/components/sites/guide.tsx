import { routes } from '@crm/core'
import { Button, Card, Notice, Tabs } from '@/components/ui'
import { CopyButton } from './controls'
import styles from '@/app/(app)/website/sites.module.css'

export function Guide({ siteId, publicUrl, domain, php }: { siteId: string, publicUrl: string, domain: string, php: boolean }) {
  const base = `${routes.websites}/${siteId}?tab=huong-dan`
  const sections = [
    {
      id: 'cau-hinh', title: '1. Cấu hình máy chủ',
      text: php ? 'Đọc biến môi trường trong PHP. Chỉ lưu token và khóa webhook ở máy chủ website.'
        : 'Khai báo trong config/services.php của Laravel. Đặt token và khóa webhook trong biến môi trường của máy chủ.',
      code: php ? `$crm = '${publicUrl}';\n$site = '${siteId}';\n$token = getenv('CRM_SITE_TOKEN');\n$secret = getenv('CRM_WEBHOOK_SECRET');`
        : `'crm' => [\n    'url' => '${publicUrl}',\n    'site' => '${siteId}',\n    'token' => env('CRM_SITE_TOKEN'),\n    'secret' => env('CRM_WEBHOOK_SECRET'),\n],`,
    },
    {
      id: 'khoa', title: '2. Đăng ký khóa công khai',
      text: 'Chỉ chạy khi chưa có khóa. Tạo cặp khóa EC P-256 trên máy chủ website trong thư mục trống, ngoài thư mục web. Giữ file riêng, dán nội dung file công khai ở bước 2 của tab Kết nối.',
      code: 'umask 077\nopenssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out crm-private.pem\nopenssl pkey -in crm-private.pem -pubout -out crm-public.pem',
    },
    {
      id: 'widget', title: '3. Tích hợp widget',
      text: 'Tạo URL đã ký trên máy chủ. Dùng đúng origin của trang quản trị, gồm giao thức và cổng nếu có. Đặt URL vào src của script. Khai báo data-csrf-token và data-authorize-url trỏ đến đường dẫn nội bộ chỉ cho biên tập viên đã đăng nhập. Đường dẫn này nhận body và id, trả về proof đã ký.',
      code: `${php ? '' : "$site = config('services.crm.site');\n$token = config('services.crm.token');\n$crm = config('services.crm.url');\n"}$origin = 'https://${domain.replaceAll("'", "\\'")}';
$expires = time() + 900;
$message = implode("\\n", ['widget', $site, $origin, $expires]);
$signature = hash_hmac('sha256', $message, hash('sha256', $token));
$src = $crm . '/widget/v1/ai-writer.js?' . http_build_query([
    'site' => $site, 'expires' => $expires, 'signature' => $signature,
]);`,
    },
    {
      id: 'nhan-bai', title: '4. Nhận bài qua webhook',
      text: 'Lưu URL nhận bài và cấp khóa ở bước 3 của tab Kết nối. Xác thực X-Signature bằng HMAC-SHA256 trên các trường dưới đây, nối bằng ký tự xuống dòng. Dùng nội dung thô của yêu cầu. Kiểm tra thời gian và chống tạo bài trùng theo X-Event-Id. Với article.ready, sau khi lưu bài, trả HTTP 2xx và JSON có success bằng true cùng id_post của bài.',
      code: 'X-Timestamp\nX-Article-Event\nX-Event-Id\nX-Job-Id\nX-Client-Request-Id\nbody',
    },
  ]
  return <div className={styles.guide}>
    <Tabs current={php ? `${base}&kit=php` : base} label="Nền tảng" items={[
      { label: 'Laravel', href: base }, { label: 'PHP thuần', href: `${base}&kit=php` },
    ]} />
    <Card title="Mục lục" actions={<><Button size={32} disabled>Tải ZIP</Button><Button size={32} disabled>Kiểm tra cập nhật</Button></>}>
      <nav aria-label="Mục lục">{sections.map(section => <a key={section.id} href={`#${section.id}`}>{section.title}</a>)}</nav>
    </Card>
    <Notice>Chưa có gói ZIP hoặc thông tin phiên bản. Bạn có thể dùng hướng dẫn tích hợp thủ công dưới đây.</Notice>
    {sections.map(section => <Card key={section.id} id={section.id} title={section.title} actions={<CopyButton value={section.code} />}>
      {section.text}
      <pre>{section.code}</pre>
    </Card>)}
  </div>
}
