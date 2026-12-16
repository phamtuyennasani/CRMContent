import { routes } from '@crm/core'
import { Button, ButtonLink, Card, Notice, Tabs } from '@/components/ui'
import { CopyButton } from './controls'
import styles from '@/app/(app)/website/sites.module.css'

/** Đoạn nhúng widget: script của CRM và AIConfig đặt trước script. */
export function widgetSnippet(publicUrl: string) {
  return `<div id="news-ai-writer"></div>
<script>
const AIConfig = {
    token: 'TOKEN_WEBSITE', // token ở tab Kết nối
    mount: '#news-ai-writer', // vị trí đặt nút
    form: '#news-main-form', // form bài viết
    customStyle: false,
    customClass: '',
    apiContentLocal: { // key AI riêng của website, bỏ nếu không có
        api_key: '',
        base_url: '',
        model: [],
    },
    apiImageLocal: { // key tạo ảnh riêng của website, bỏ nếu không có
        api_key: '',
        base_url: '',
        model: '',
    },
    languages: {
        source: 'vi',
        targets: [],
    },
    fields: {
        Title: '[name="name[$lang]"]',
        SeoTitle: '[name="seo[title][$lang]"]',
        Content: '[name="content[$lang]"]',
        Desc: '[name="desc[$lang]"]',
        Slug: '[name="slug[$lang]"]',
        Description: '[name="seo[description][$lang]"]',
        Keywords: '[name="seo[keywords][$lang]"]',
        FocusKeyword: '[name="seo[focus_keyword][$lang]"]',
    },
};
</script>
<script src="${publicUrl}/widget/v1/ai-writer.js" defer></script>`
}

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
      text: 'Gắn script và khai báo AIConfig trong trang thêm/sửa bài của website. Thay token bằng token đã cấp ở bước 1 của tab Kết nối. Bỏ apiContentLocal, apiImageLocal nếu website không có key AI riêng.',
      code: widgetSnippet(publicUrl),
    },
    {
      id: 'nhan-bai', title: '4. Nhận bài qua webhook',
      text: 'Lưu URL nhận bài và cấp khóa ở bước 3 của tab Kết nối. Xác thực X-Signature bằng HMAC-SHA256 trên các trường dưới đây, nối bằng ký tự xuống dòng. Dùng nội dung thô của yêu cầu. Kiểm tra thời gian và chống tạo bài trùng theo X-Event-Id. Với article.ready, chỉ trả HTTP 2xx và JSON có success bằng true cùng id_post khi đã lưu ảnh và bài viết.',
      code: 'X-Timestamp\nX-Article-Event\nX-Event-Id\nX-Job-Id\nX-Client-Request-Id\nbody',
    },
    {
      id: 'luu-anh', title: '5. Lưu ảnh trên website',
      text: 'Webhook article.ready gửi ảnh đại diện và các ảnh trong bài qua mảng Images. Sau khi xác thực, dùng hàm mẫu dưới đây để lưu WebP từ Base64 theo tên trong FileName. Hàm cập nhật đường dẫn trong Image.Url và Content. Lưu bài từ $article đã cập nhật. Cho phép các thẻ figure, img và figcaption khi lọc HTML.',
      code: php ? `require_once __DIR__ . '/crm-images.php';
$payload = json_decode($rawBody, true, 512, JSON_THROW_ON_ERROR);
$article = crmStoreArticleImages(
    $payload[0], __DIR__ . '/uploads/crm', '/uploads/crm'
);` : `require_once app_path('Support/crm-images.php');
$payload = json_decode($request->getContent(), true, 512, JSON_THROW_ON_ERROR);
$article = crmStoreArticleImages(
    $payload[0], public_path('uploads/crm'), asset('uploads/crm')
);`,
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
      {section.id === 'luu-anh' && <ButtonLink variant="secondary" size={32} href="/integrations/crm-images.txt" download="crm-images.php" prefetch={false}>
        Tải hàm lưu ảnh PHP
      </ButtonLink>}
    </Card>)}
  </div>
}
