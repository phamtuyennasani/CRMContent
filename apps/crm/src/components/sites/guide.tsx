import { webhookReceiverLaravel, webhookReceiverPhp, webhookSecretPlaceholder, type ReceiverFile } from '@crm/core'
import { Card, CopyButton, Notice } from '@/components/ui'
import { ReceiverFiles } from './controls'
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
    // Ô dùng CKEditor 4/5 hoặc TinyMCE: widget tự ghi vào trình soạn thảo, chỉ cần selector của textarea gốc.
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

type Section = { id: string, title: string, text: string, code: string, items?: [string, string][], files?: ReceiverFile[] }

/** Hướng dẫn gắn widget, nhận bài qua webhook và ký yêu cầu API từ máy chủ. */
export function Guide({ publicUrl, tokenIssued, siteId }: { publicUrl: string, tokenIssued: boolean, siteId: string }) {
  const widget: Section[] = [
    {
      id: 'widget', title: '1. Gắn widget',
      text: `Dán đoạn mã vào trang thêm/sửa bài của website: thẻ div đặt ở chỗ muốn hiện nút, sau đó khai báo AIConfig rồi tải script. Chỉ cần vậy: widget tự gắn nút "Viết bài AI", không cần gọi hàm khởi tạo. Thay TOKEN_WEBSITE bằng token của website (bước 1 của tab Kết nối). Widget chỉ chạy trên tên miền đã khai báo cho website đó trong CRM.`,
      code: widgetSnippet(publicUrl),
    },
    {
      id: 'tuy-chon', title: '2. Các tùy chọn của AIConfig',
      text: 'Bỏ các mục không dùng. Mỗi selector trong fields được tìm bên trong form và phải khớp đúng một phần tử.',
      items: [
        ['token', 'Token của website ở tab Kết nối. Bắt buộc.'],
        ['mount, form', 'Selector của chỗ đặt nút "Viết bài AI" và của form bài viết. Bắt buộc.'],
        ['customStyle, customClass', 'customStyle: true thay nút mặc định bằng nút trơn có class crm-ai-launch để website tự trang trí. customClass thêm class vào nút.'],
        ['apiContentLocal', 'Key AI viết bài riêng của website: api_key, base_url, model (một model hoặc danh sách). Có mục này thì widget hiện lựa chọn "Key trên website".'],
        ['apiImageLocal', 'Key tạo ảnh riêng của website: api_key, base_url, model. Dùng được kể cả khi không có apiContentLocal; thiếu base_url thì lấy base_url của apiContentLocal.'],
        ['languages', 'source là ngôn ngữ gốc, targets là các ngôn ngữ cần dịch. Bắt buộc khi selector có $lang.'],
        ['fields', 'Ô nhận từng phần của bài: Title, SeoTitle, Content, Desc, Slug, Description, Keywords, FocusKeyword. $lang được thay bằng mã ngôn ngữ. Ô có selector không chứa $lang chỉ nhận bài ở ngôn ngữ gốc.'],
        ['fieldsByLocale', 'Tùy chọn: khai báo fields riêng cho một ngôn ngữ khi tên ô không theo mẫu $lang.'],
        ['defaults', 'Tùy chọn: giá trị mặc định của form widget, gồm model, tone, style, length, instructions, use_research, generate_images.'],
      ],
      code: `defaults: {
    tone: 'Chuyên nghiệp',
    style: 'SEO',
    length: 1200,
    use_research: true,
    generate_images: true,
},`,
    },
    {
      id: 'trinh-soan-thao', title: '3. Ô dùng trình soạn thảo, ô cần xử lý riêng (không bắt buộc)',
      text: 'Mọi thứ vẫn chỉ nằm trong AIConfig, không cần viết thêm code ở chỗ khác. Ô dùng CKEditor 4, CKEditor 5 hoặc TinyMCE: không cần làm gì thêm, cứ ghi selector của textarea gốc như mọi ô khác, widget tự nhận ra trình soạn thảo và ghi vào đó. Chỉ khi một ô cần cách điền riêng, thay chuỗi selector của ô đó trong fields bằng một đối tượng gồm selector và hàm setValue(element, value) (có thể thêm getValue(element) để widget đọc nội dung đang có). Ví dụ dưới đây: ô Slug không điền khi trang đang bật tự tạo slug, các ô khác giữ nguyên.',
      code: `const AIConfig = {
    // ... các tùy chọn khác giữ nguyên như mục 1
    fields: {
        Title: '[name="name[$lang]"]',
        Content: '[name="content[$lang]"]', // ô CKEditor/TinyMCE: vẫn chỉ cần selector
        Slug: { // ô cần xử lý riêng: đối tượng thay cho chuỗi
            selector: '[name="slug[$lang]"]',
            setValue: (element, value) => {
                if (document.querySelector('[data-slug-auto]')?.checked) return;
                element.value = value;
                element.dispatchEvent(new Event('input', { bubbles: true }));
            },
        },
    },
};`,
    },
    {
      id: 'bien-tap-vien', title: '4. Biên tập viên thấy gì trong widget',
      text: 'Widget đọc quyền của khách ở CRM mỗi lần mở, nên không cần sửa mã khi đổi gói.',
      items: [
        ['Nguồn viết', 'Hạn mức của gói (chế độ công ty), key lưu trong CRM, key trên website. Chỉ có một nguồn thì widget không hiện khung chọn.'],
        ['Dùng dữ liệu tìm kiếm web', 'Chỉ hiện khi khách có API tìm kiếm: chế độ single là API tìm kiếm cài trong CRM; khách của công ty là key tìm kiếm riêng của khách hoặc API của công ty khi được cho phép.'],
        ['Tạo ảnh cho bài viết', 'Chỉ hiện khi có nguồn ảnh: API ảnh của CRM (theo quyền ảnh của khách), key ảnh lưu trong CRM hoặc apiImageLocal. Có từ 2 nguồn trở lên thì biên tập viên chọn nguồn ảnh.'],
        ['Ảnh của bài', 'Widget không chèn ảnh vào nội dung. Ảnh đại diện và ảnh trong bài hiện thành danh sách kèm nút tải xuống (đúng tên tệp WebP). Trong nội dung chỉ có dòng ghi chú [Chèn ảnh 1: tên-tệp.webp — chú thích] ở chỗ cần chèn. Biên tập viên tải ảnh, đăng lên máy chủ website rồi thay dòng ghi chú bằng ảnh.'],
        ['Áp dụng vào form', 'Điền bài và các bản dịch vào đúng ô, rồi phát sự kiện crm-ai:article-group trên form với article_ref, article_group_id và source_job_id để website lưu liên kết giữa các bản dịch.'],
      ],
      code: `document.querySelector('#news-main-form').addEventListener('crm-ai:article-group', event => {
    console.log(event.detail.article_group_id, event.detail.source_job_id);
});`,
    },
  ]
  const media = `${publicUrl}/media`
  const delivery: Section[] = [
    {
      id: 'nhan-bai', title: '5. CRM gửi gì qua webhook',
      text: 'Khi bài viết xong (tự gửi về website hoặc bấm Gửi bài trong CRM), CRM gửi một yêu cầu POST tới URL nhận bài khai báo ở bước 3 của tab Kết nối. URL phải truy cập được từ Internet, không chuyển hướng và trả lời trong 15 giây. Chỉ bài viết xong mới được gửi, bài viết lỗi không gửi webhook (xem lỗi trong CRM). Website viết bằng ngôn ngữ nào cũng nhận được, ví dụ bên dưới là một yêu cầu đầy đủ gồm header và nội dung JSON.',
      items: [
        ['Content-Type', 'application/json'],
        ['X-Article-Event', 'article.ready: bài mới, website tạo bài. article.updated: bản sửa hoặc bản làm mới của bài đã gửi, website ghi đè bài có mã IdPost. Giá trị khác thì trả HTTP 400.'],
        ['X-Event-Id', 'Mã sự kiện, giữ nguyên ở mọi lần gửi lại. Dùng để bỏ qua lần gửi trùng.'],
        ['X-Job-Id', 'Mã bài viết trong CRM.'],
        ['X-Client-Request-Id', 'Mã yêu cầu lúc tạo bài.'],
        ['X-Timestamp', 'Thời điểm gửi, tính bằng giây Unix.'],
        ['X-Signature', 'sha256= và chữ ký HMAC-SHA256 dạng hex. Code dựng sẵn ở mục 6 và 7 tự kiểm, cách tự kiểm ở mục 8.'],
        ['Nội dung', 'Mảng gồm một bài như ví dụ. Image là ảnh đại diện. Images chứa ảnh đại diện và ảnh trong bài, kèm dữ liệu WebP dạng Base64. PublishAt chỉ có khi bài được hẹn giờ đăng.'],
        ['IdPost', 'Chỉ có khi sự kiện là article.updated: mã bài website đã trả về (id_post) ở lần gửi đầu. Website cập nhật đúng bài đó rồi trả lại cùng mã. Chưa cập nhật được thì trả HTTP 400, CRM dừng gửi và không tạo bài trùng.'],
      ],
      code: `POST /crm-webhook.php HTTP/1.1
Content-Type: application/json
X-Article-Event: article.ready
X-Event-Id: 5f0c2d9e-8a41-4c1b-9d3e-2b7a6c1f0e94
X-Job-Id: 9b1e4a27-3c55-4f0a-a8d2-61e7f3b0c5d8
X-Client-Request-Id: crm-9b1e4a27
X-Timestamp: 1797408000
X-Signature: sha256=3a7f...c91e

[
  {
    "Title": "Cách chọn đàn guitar cho người mới",
    "SeoTitle": "Cách chọn đàn guitar cho người mới bắt đầu",
    "Content": "<p>...</p><figure><img src=\\"${media}/chon-dan-guitar-1.webp\\" alt=\\"...\\"><figcaption>...</figcaption></figure>",
    "Slug": "cach-chon-dan-guitar",
    "Desc": "<p>Tóm tắt...</p>",
    "Description": "Mô tả SEO...",
    "Keywords": ["đàn guitar", "chọn đàn"],
    "FocusKeyword": "đàn guitar",
    "Image": { "Url": "${media}/chon-dan-guitar.webp", "Alt": "..." },
    "Images": [
      {
        "Slot": 0, "Role": "cover", "FileName": "chon-dan-guitar.webp",
        "Url": "${media}/chon-dan-guitar.webp", "Alt": "...", "Caption": null,
        "Width": 1536, "Height": 1024, "MimeType": "image/webp", "Base64": "UklGR..."
      }
    ],
    "PublishAt": "2026-12-20T02:00:00.000Z"
  }
]`,
    },
    {
      id: 'tep-nhan-bai', title: '6. Code nhận bài dựng sẵn · PHP thuần',
      text: 'Code dưới đây tự kiểm chữ ký, từ chối yêu cầu cũ, bỏ qua lần gửi trùng, lưu ảnh vào thư mục của website, thay đường dẫn ảnh trong bài và trả lời CRM. Website chỉ cần làm 4 việc rồi bài viết xong sẽ được gửi về tự động.',
      items: [
        ['Bước 1', 'Sao chép code, lưu thành file trên máy chủ website, ví dụ crm-webhook.php. Thư mục ảnh và thư mục crm-data cần quyền ghi.'],
        ['Bước 2', 'Sửa thư mục ảnh (CRM_IMAGE_DIR, CRM_IMAGE_URL) và viết hàm crm_save_article để lưu bài vào cơ sở dữ liệu của website, trả về mã bài. Viết thêm hàm crm_update_article để nhận bài sửa và bài làm mới từ CRM (ghi đè bài cũ).'],
        ['Bước 3', `Dán khóa webhook vào CRM_WEBHOOK_SECRET (thay ${webhookSecretPlaceholder}). Hoặc bấm "Code nhận bài" ở bước 3 của tab Kết nối để lấy code đã gắn sẵn khóa của website.`],
        ['Bước 4', 'Khai báo URL của file, ví dụ https://ten-mien/crm-webhook.php, ở bước 3 của tab Kết nối.'],
        ['Lưu ý', 'Cấp lại khóa webhook thì phải thay khóa trong file. Không đưa file có khóa lên kho mã công khai.'],
      ],
      code: webhookReceiverPhp({ secret: null, crmUrl: publicUrl }),
    },
    {
      id: 'laravel', title: '7. Code nhận bài dựng sẵn · Laravel',
      text: 'Cùng việc như mục 6 nhưng theo cách của Laravel 9 trở lên: khóa đặt trong .env, ảnh lưu qua Storage, chống gửi trùng bằng Cache. Thêm hoặc tạo 4 tệp dưới đây trong dự án Laravel.',
      items: [
        ['Bước 1', `Thêm khóa webhook vào .env (thay ${webhookSecretPlaceholder}). Hoặc bấm "Code nhận bài" ở bước 3 của tab Kết nối, chọn Laravel để lấy dòng .env đã có khóa.`],
        ['Bước 2', 'Thêm cấu hình vào mảng trong config/services.php và route vào routes/web.php. Route đã bỏ kiểm tra CSRF vì yêu cầu đến từ CRM.'],
        ['Bước 3', 'Tạo app/Http/Controllers/CrmWebhookController.php và viết hàm saveArticle để lưu bài, trả về mã bài. Viết thêm hàm updateArticle để nhận bài sửa và bài làm mới từ CRM (ghi đè bài cũ).'],
        ['Bước 4', 'Chạy php artisan storage:link (một lần) và php artisan config:cache nếu website có cache cấu hình. Khai báo URL https://ten-mien/crm/webhook ở bước 3 của tab Kết nối.'],
        ['Lưu ý', 'Cache phải lưu bền (file, database hoặc redis, không dùng array) để bỏ qua đúng lần gửi trùng.'],
      ],
      code: '',
      files: webhookReceiverLaravel({ secret: null, crmUrl: publicUrl }),
    },
    {
      id: 'tu-viet', title: '8. Nền tảng khác: tự viết code nhận bài',
      text: 'Làm đúng 3 việc như code dựng sẵn ở mục 6 và 7. Kiểm chữ ký: ghép các giá trị dưới đây bằng ký tự xuống dòng, tính HMAC-SHA256 bằng khóa webhook (hiện khi cấp hoặc cấp lại khóa ở bước 3 của tab Kết nối), so với X-Signature; dùng nội dung thô của yêu cầu và từ chối khi X-Timestamp lệch quá 5 phút. Lưu ảnh từ Base64 theo FileName, thay Url của ảnh trong Content và Image.Url. Lưu bài xong mới trả HTTP 2xx kèm JSON như ví dụ; phản hồi khác coi như chưa nhận và CRM gửi lại với cùng X-Event-Id, nên bỏ qua sự kiện đã lưu.',
      code: `chuoi_ky    = X-Timestamp + "\\n" + X-Article-Event + "\\n" + X-Event-Id + "\\n"
            + X-Job-Id + "\\n" + X-Client-Request-Id + "\\n" + noi_dung_tho
X-Signature = "sha256=" + hex(HMAC_SHA256(khoa_webhook, chuoi_ky))

Trả lời khi đã lưu bài:
HTTP/1.1 200 OK
Content-Type: application/json

{"success": true, "id_post": 123}`,
    },
  ]
  const signing: Section = {
    id: 'khoa-ky-api', title: '9. Khóa ký cho API máy chủ',
    text: 'Dùng khi máy chủ website gọi API của CRM. Widget và webhook không dùng khóa này.',
    items: [
      ['Tạo khóa', 'Trong tab Kết nối, chọn “Tạo khóa ký” ở bước 2. Tải tệp .pem, lưu bên ngoài thư mục công khai trên máy chủ rồi xác nhận kích hoạt. Nếu website đã có cặp khóa EC P-256, chọn “Dùng khóa có sẵn” để nhập khóa công khai.'],
      ['Khóa riêng', 'Trình duyệt tạo khóa riêng dạng PKCS#8. CRM chỉ lưu khóa công khai. Không đưa tệp .pem vào AIConfig hoặc kho mã nguồn. Nếu mất tệp, chọn “Thay khóa ký” rồi cập nhật máy chủ.'],
      ['Gọi API', 'Dùng token ở bước 1 và ký từng yêu cầu bằng ECDSA P-256 với SHA-256. Gửi chữ ký qua X-Site-Proof. Mã website (site_id) dùng trong chuỗi ký nằm bên dưới.'],
    ],
    code: siteId,
  }
  const card = (section: Section) => <Card key={section.id} id={section.id} title={section.title} actions={section.code ? <CopyButton value={section.code} /> : undefined}>
    {section.text}
    {section.items && <dl className={styles.options}>{section.items.map(([name, detail]) => <div key={name}>
      <dt>{/^[\w, -]+$/.test(name) ? <code>{name}</code> : <strong>{name}</strong>}</dt><dd>{detail}</dd></div>)}</dl>}
    {section.code && <pre className={section.id === 'tep-nhan-bai' ? styles.long : undefined}>{section.code}</pre>}
    {section.files && <ReceiverFiles files={section.files} />}
  </Card>
  return <div className={styles.guide}>
    {!tokenIssued && <Notice tone="warning">Website này chưa có token. Cấp token ở bước 1 của tab Kết nối rồi mới gắn widget.</Notice>}
    <Card title="Mục lục">
      <nav aria-label="Mục lục">{[...widget, ...delivery, signing].map(section => <a key={section.id} href={`#${section.id}`}>{section.title}</a>)}</nav>
    </Card>
    {widget.map(card)}
    <Card title="Nhận bài tự động · tùy chọn" className={styles.part}>
      <p>Chỉ cần khi muốn CRM tự gửi bài đã viết hoặc đã hẹn giờ về website. Widget không cần phần này: bài từ widget được điền thẳng vào form, ảnh được tải về tay.</p>
    </Card>
    {delivery.map(card)}
    {card(signing)}
  </div>
}
