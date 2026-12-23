# API và hợp đồng tương thích

**Phần A** mô tả API `v1`, widget và webhook đang chạy trong dự án này. **Phần B** lưu thông tin của [hệ thống cũ](01-phan-tich-he-thong-cu.md) để đối chiếu khi chuyển đổi.

# Phần A. Hợp đồng với website khách

## A1. Chọn cách tích hợp

| Mục đích | Điểm bắt đầu | Xác thực |
|---|---|---|
| Máy chủ website tạo bài, hẹn giờ viết, quản lý danh mục | [API máy chủ](#a2-api-máy-chủ-gọi-máy-chủ) | Token website. Thêm chữ ký nếu website đã đăng ký khóa ký hoặc bật yêu cầu ký |
| Biên tập viên viết và điền bài ngay trong trang quản trị | [Script nhúng](#a5-script-nhúng) dùng [API widget](#a3-api-widget-gọi-từ-trình-duyệt) | Token website và `Origin` của trang quản trị |
| CRM gửi bài về máy chủ website | [Webhook](#a6-webhook-gửi-về-website) | Chữ ký HMAC bằng khóa webhook của website |

Giữ nguyên tên miền CRM, đường dẫn và query. Ví dụ, `/v1/models/` khác `/v1/models`. Tránh chuyển hướng ở proxy. Gửi nội dung JSON bằng UTF-8 với `Content-Type: application/json`. Lỗi API có dạng `{"error":{"code":"invalid_request","message":"..."}}`, có thể kèm `error.details`.

## A2. API máy chủ gọi máy chủ

Gửi `Authorization: Bearer <site token>` cho mọi yêu cầu. **Website tạo mới trong CRM mặc định yêu cầu chữ ký máy chủ.** Đăng ký khóa công khai trước khi gọi API, sau đó gửi `X-Site-Proof` cho từng yêu cầu, kể cả GET và DELETE. Website yêu cầu chữ ký nhưng chưa có khóa sẽ nhận 403 `site_signing_key_required`. Chỉ website cũ chưa bật yêu cầu ký và chưa có khóa công khai mới dùng riêng token. Cách ký ở [mục A4](#a4-chữ-ký).

| Method | Đường dẫn | Ghi chú |
|---|---|---|
| POST | `/v1/article-jobs` | Cần `Idempotency-Key`. Trả 202 kèm `job_id`, `status`, `version` |
| GET | `/v1/article-jobs/:job_id` | Trạng thái viết và giao bài |
| GET | `/v1/article-jobs/:job_id/result` | 200 mảng một bài, 202 đang chạy, 409 lỗi hoặc đã hủy |
| GET | `/v1/models` | `key_mode`, `data[]` cho phần chữ, `image_models[]` nếu có, mức giữ nếu dùng Credit |
| GET | `/v1/usage?date=YYYY-MM-DD` | Gói đang dùng của khách: `plan_name`, `plan_days`, `active_from`, `active_until`. `month` giữ tên cũ nhưng là hạn mức của **cả gói**, `resets_at` là lúc gói hết hạn. `auto_renew` là `true` khi hết hạn thì tự sang chu kỳ mới và cấp lại hạn mức. `day` là giới hạn trong ngày, `null` khi gói không giới hạn theo ngày. Gói Credit có thêm `extra` (`remaining`, `reserved`) là Credit mua thêm, dùng khi phần của gói không đủ. Bỏ `date` để xem hiện tại |
| GET | `/v1/articles` | `from`, `to`, `q`, `cursor`, `limit` tối đa 100 |
| GET | `/v1/schedules` | Thêm `status`, mặc định `scheduled` |
| PATCH | `/v1/schedules/:job_id` | Cần `If-Match: "<version>"`. Thiếu trả 428, phiên bản cũ trả 412. Trả `ETag` |
| DELETE | `/v1/schedules/:job_id` | 204, gọi lại khi đã hủy vẫn trả 204 |
| POST | `/v1/articles/:article_id/rewrites` | Chỉ bài `ready`, cần `Idempotency-Key`. Tạo bản xem trước mới |
| POST, GET | `/v1/site-content` | POST nhận `items` gồm 1–100 mục. GET phân trang theo `cursor`, `limit` |
| DELETE | `/v1/site-content/:id` | Xóa theo mã nội dung của website |

Danh sách phân trang trả `{data, next_cursor}`. Ngày tính theo giờ +07:00. DELETE chấp nhận nội dung rỗng kể cả khi có `Content-Type: application/json`.

### Ví dụ tạo bài có ảnh

Lấy mã model từ `GET /v1/models` và thay `MODEL_VIET` bằng giá trị `data[].model` được cấp. Gửi `POST /v1/article-jobs` với `Idempotency-Key` riêng cho lần tạo này. Nội dung dưới đây tạo bản xem trước với hai ảnh trong bài và bỏ ảnh đại diện.

```json
{
  "mode": "preview",
  "key_mode": "service",
  "model": "MODEL_VIET",
  "keyword": "cách chọn đàn guitar",
  "tone": "Thân thiện",
  "style": "Hướng dẫn",
  "length": 900,
  "generate_images": true,
  "image_cover": false,
  "inline_images": 2
}
```

- Các trường bắt buộc là `model`, `keyword` (1–500 ký tự), `tone` (1–240), `style` (1–500) và `length` (số nguyên 600–2.500 từ, có thể thấp hơn theo gói). `instructions` tối đa 4.000 ký tự. `use_research` mặc định `true`. Có thể gửi `exclude_content_ids` tối đa 20 mã.
- Chỉ `mode: "scheduled"` đi kèm `scheduled_at`. Dùng thời điểm ISO 8601 có múi giờ trong tương lai, cách hiện tại tối đa 366 ngày. Nếu bỏ `mode`, CRM chọn `scheduled` khi có giờ hẹn, còn lại là `preview`. Máy chủ hẹn giờ bắt đầu viết. Khi viết xong, CRM xếp gửi webhook nếu bài qua bước duyệt tự động. Bản xem trước dùng API đọc kết quả.
- Chọn `key_mode: "service"` để dùng gói CRM và chỉ gửi mã model cho phần chữ. Chọn `"own"` để dùng key riêng với `api_key` (hoặc `keyAI`) và `base_url` HTTPS công khai. Nếu thiếu `base_url`, CRM nhận `provider` là `openai`, `xai` hoặc `anthropic` để chọn địa chỉ chính thức. Nếu bỏ `key_mode`, CRM dùng chế độ của gói.
- Khi viết bằng gói CRM, có thể gửi `expected_quota` dạng `{"mode":"articles"}` hoặc `{"mode":"credits","credit_value_vnd":1000,"credit_hold":5}` theo mức giữ đã xác nhận. Nếu gói hoặc mức giữ thay đổi, CRM trả 409 `quota_changed`. `credit_value_vnd` là giá bán 1 Credit để hiển thị, không dùng để tính số Credit bị trừ. Số Credit tính theo [giá Credit của model](05-che-do-ban-giao.md#giá-credit-và-cách-trừ-credit). Báo giá `image_credit_hold` trong danh sách model dùng model ảnh mặc định và 3 ảnh. Số lượng hoặc model ảnh khác có thể làm thay đổi mức giữ.
- `generate_images` mặc định tắt. Khi bật, `image_cover` mặc định `true`, `inline_images` là số nguyên 0–5, mặc định 2. Tổng phải từ 1 đến 6. `image_model` chọn model ảnh của CRM, kể cả khi phần chữ dùng key riêng. Nếu bỏ qua, CRM dùng model ảnh mặc định hoặc model khả dụng đầu tiên. Xem [nguồn ảnh và hạn mức](06-tao-anh.md#7-key-hạn-mức-và-giá).
- `use_extra_credits` mặc định `true`: gói Credit không đủ thì lấy tiếp từ Credit mua thêm. Gửi `false` để bài chỉ dùng Credit của gói, thiếu thì CRM trả 429 `quota_exhausted`. Lựa chọn được lưu theo bài và giữ nguyên khi đổi lịch, tạo lại ảnh, viết lại. PATCH lịch và yêu cầu viết lại có thể gửi giá trị mới.
- Các trường nhóm bài và bản dịch gồm `languages`, `locale`, `article_ref`, `translation_source`, `translation_of_job_id`. Xem [quy tắc ngôn ngữ](../packages/core/src/writing/languages.ts).
- API từ chối trường lạ. POST tạo bài và PATCH lịch nhận tối đa 1 MiB. PATCH lịch không cho đổi các trường ảnh. Khi đổi giờ, CRM tính lại cả hạn mức ảnh và Credit theo gói phủ giờ mới. Giờ hẹn phải nằm trong thời hạn của một gói đã đăng ký, nếu không CRM trả 403 `package_inactive`. Nếu không đủ, lịch và khoản giữ cũ vẫn nguyên.

## A3. API widget gọi từ trình duyệt

Widget lấy website từ `Authorization: Bearer <site token>`. Mỗi yêu cầu GET hoặc POST cần `Origin` khớp chính xác host và cổng đã khai báo, kể cả tiền tố `www`. Production yêu cầu HTTPS. Các đường dẫn dưới đây không chứa mã website. Widget không dùng chữ ký URL, `X-Site-Proof` hay token đọc riêng.

| Method | Đường dẫn | Kết quả |
|---|---|---|
| GET | `/v1/widget/models` | Các nguồn viết, nguồn ảnh và khả năng nghiên cứu |
| POST | `/v1/widget/previews` | Cần `Idempotency-Key`. 202 kèm `job_id`, `status`, `version` và thông tin nhóm bài |
| GET | `/v1/widget/previews/:job_id` | Trạng thái viết, `writing_stage`, lỗi và báo cáo SEO nếu có |
| GET | `/v1/widget/previews/:job_id/result` | 200 mảng một bài có `Images[]` để tải về, 202 đang chạy, 409 lỗi hoặc đã hủy |
| OPTIONS | Bốn đường dẫn trên | CORS preflight, 204, `Access-Control-Max-Age: 600` |

- Preflight cần `Origin`, đúng phương thức và chỉ yêu cầu các header `authorization`, `content-type`, `idempotency-key`. Trình duyệt gửi token ở yêu cầu thật. Token sai trả 401, sai nguồn trả 403. Widget chỉ đọc được bản xem trước do widget tạo từ cùng website và `Origin`.
- Giới hạn theo cặp website và IP trong 60 giây là 120 lượt đọc chung cho ba đường dẫn GET và 12 lượt tạo. Khi bị giới hạn, CRM trả 429 `rate_limit` kèm `Retry-After: 60`.
- `GET /v1/widget/models` trả `crm_mode`, `service` (gói và `data[]`, hoặc `null`; `service.credits` gồm `name` là tên gói widget hiện ở ô số dư, `month` là phần còn lại của cả gói, `ends_at` là lúc hết hạn, `auto_renew` cho biết lúc đó gói có tự sang chu kỳ mới hay không, `today` chỉ có khi gói giới hạn theo ngày), `connections[]` (mã `id`, tên và model của key viết đã lưu), `images.service` (model ảnh CRM và thông tin Credit hoặc hạn mức, hoặc `null`), `images.connection` (có key ảnh mặc định đã lưu hay chưa) và `research`.
- POST nhận tối đa 512 KiB. Dùng các trường viết bài ở A2, bỏ `mode` và `scheduled_at`. Những trường bổ sung dưới đây **chỉ dùng cho widget**.

| Lựa chọn | Trường gửi khi tạo bản xem trước |
|---|---|
| Viết bằng kết nối đã lưu trong CRM | `key_mode: "own"`, `connection_id` và `model` khớp `connections[]`. Bỏ thông tin key viết trực tiếp |
| Ảnh CRM | `generate_images: true`, `image_source: "service"`, có thể chọn `image_model` |
| Ảnh dùng key mặc định của khách trong CRM | `generate_images: true`, `image_source: "connection"` |
| Ảnh dùng key website | `generate_images: true`, `image_source: "web"`, `image_model`, `image_api_key`, `image_base_url`. Nếu bỏ địa chỉ ảnh, CRM dùng `base_url` gửi cùng yêu cầu |

Chọn nguồn ảnh độc lập với nguồn viết. Ví dụ, giữ `key_mode: "service"` trong ví dụ A2, bỏ `mode` và thêm `"image_source": "connection"` nếu `images.connection` là `true`. Khi bật tạo ảnh và bỏ `image_source`, CRM dùng `web` nếu có `image_api_key`, mặc định còn lại là `service`. Chỉ gửi `image_api_key` và `image_base_url` cho nguồn `web`.

## A4. Chữ ký

### API máy chủ

Trong **Website → Kết nối → Khóa ký API**, chọn **Tạo khóa ký**. Trình duyệt tạo cặp khóa ECDSA P-256. Tải tệp `.pem` chứa khóa riêng PKCS#8, lưu trên máy chủ website bên ngoài thư mục công khai rồi xác nhận kích hoạt. Chỉ khóa công khai SPKI được gửi đến CRM. Nếu máy chủ đã có cặp khóa, chọn **Dùng khóa có sẵn** và dán khóa công khai PEM. Lấy `site_id` ở mục 9 của tab **Hướng dẫn tích hợp**.

Khi thay khóa, khóa cũ hết hiệu lực ngay khi xác nhận. CRM không thể cấp lại tệp khóa riêng đã mất. Widget và webhook dùng cơ chế xác thực riêng.

Tính `token_hash = sha256_hex(site_token)`. Dùng khóa riêng ECDSA P-256 và SHA-256 ký 11 dòng sau, nối bằng `\n` và giữ nguyên byte của nội dung cũng như thứ tự query. Dòng cuối không thêm ký tự xuống dòng.

```text
site-request-v1
{site_id}
{token_hash}
{METHOD}
{đường dẫn + query gốc}
{Origin hoặc rỗng}
{sha256_hex(nội dung thô)}
{Idempotency-Key hoặc rỗng}
{If-Match hoặc rỗng}
{created}
{nonce}
```

- Gửi `X-Site-Proof: created.nonce.signature`. `created` tính bằng giây Unix, trễ tối đa 60 giây, sớm tối đa 10 giây. `nonce` là 32 ký tự hex chữ thường dùng một lần. `signature` là chữ ký DER mã hóa base64url không đệm.
- `Idempotency-Key` dài 1–160 ký tự ASCII in được, không có dấu cách. Khi gửi lại yêu cầu tạo bài sau lỗi mạng, giữ nguyên khóa này và nội dung, cấp `nonce` mới và ký lại nếu có ký. CRM trả yêu cầu cũ nếu trùng khớp và trả 409 nếu nội dung khác. Dùng lại chữ ký đã ghi nhận trả 409 `site_proof_replayed`.

### Webhook

Dùng **khóa webhook** dạng chuỗi để tính `X-Signature` bằng tiền tố `sha256=` ghép với HMAC-SHA256 dạng hex. Dữ liệu ký gồm giá trị của `X-Timestamp`, `X-Article-Event`, `X-Event-Id`, `X-Job-Id`, `X-Client-Request-Id` và thân yêu cầu nguyên gốc theo thứ tự này, nối bằng `\n`. Giữ khóa webhook và khóa ký riêng trên máy chủ website.

Đối chiếu [xác thực máy chủ](../packages/core/src/public/site-auth.ts), [kiểm tra Origin](../packages/core/src/public/widget-access.ts) và [chữ ký webhook](../packages/core/src/deliveries/webhook.ts).

## A5. Script nhúng

Dùng trên trang quản trị sau khi kiểm tra quyền biên tập. Người mở trang có thể đọc token website và mọi API key đưa vào JavaScript. Ưu tiên kết nối lưu trong CRM khi không muốn hiển thị key AI trong trình duyệt. Khi đổi token website, cập nhật cả máy chủ và cấu hình nhúng.

Đặt vùng gắn nút trong trang, khai báo `AIConfig` trước script và thay địa chỉ CRM, token website, các selector theo form thực tế.

```html
<form id="article">
  <div id="writer"></div>
  <input name="title">
  <textarea name="body"></textarea>
</form>
<script>
const AIConfig = {
  token: "THAY_BANG_TOKEN_WEBSITE",
  mount: "#writer",
  form: "#article",
  fields: { Title: "[name=title]", Content: "[name=body]" },
  defaults: { length: 900, generate_images: false }
}
</script>
<script src="https://crm.example.com/widget/v1/ai-writer.js"></script>
```

Widget tự gắn nút, lấy địa chỉ API từ `src` của script. Khi tạo form động, có thể gọi `window.AIWriter.mount(config)` sau khi tải script. Kết quả có hàm `destroy()` để gỡ widget.

| Cấu hình | Cách dùng |
|---|---|
| `token`, `mount`, `form` | Token lấy ở **Website → Kết nối**. Mỗi selector phải khớp đúng một phần tử |
| `fields` | Ánh xạ ít nhất một trong các trường `Title`, `SeoTitle`, `Content`, `Slug`, `Desc`, `Description`, `Keywords`. Có thể thêm `FocusKeyword`. Tên cũ `Desction` và `Từ khóa` vẫn được nhận |
| Trường tùy chỉnh | Dùng selector trong form hoặc đối tượng `{selector, setValue, getValue}`. Widget nhận diện CKEditor 4/5 và TinyMCE từ textarea gốc |
| `languages`, `fieldsByLocale` | Khai báo ngôn ngữ gốc, đích và ánh xạ trường theo ngôn ngữ. Có thể dùng `$lang` trong selector |
| `apiContentLocal` | Key viết của website gồm `api_key`, `base_url`, `model` là một tên hoặc mảng tên |
| `apiImageLocal` | Key ảnh của website gồm `api_key`, `model` là một tên và `base_url`. Có thể bỏ địa chỉ nếu đã cấu hình đầy đủ `apiContentLocal` dùng cùng địa chỉ |
| `defaults` | `model`, `tone`, `style`, `length`, `use_research`, `generate_images`, `instructions` |
| `customStyle`, `customClass` | Tùy chỉnh nút mở widget, class mặc định `.crm-ai-launch` |

Sau khi điền bài, form phát sự kiện `crm-ai:article-group` với `detail` gồm `article_ref`, `article_group_id`, `source_job_id`. Widget thay ảnh trong nội dung bằng ghi chú `[Chèn ảnh …]`. Biên tập viên tải ảnh về, đăng ảnh lên website, chèn vào vị trí ghi chú và chọn ảnh đại diện trước khi lưu bài.

Script chấm SEO riêng ở `/widget/v1/seo-score.js` cung cấp `window.SeoScore.evaluate(...)`. Xem [mã widget](../apps/widget/src/ai-writer.ts) và [bộ định tuyến API](../packages/core/src/public/v1.ts).

## A6. Webhook gửi về website

Bài có `status` là `ready` đã viết xong. Từ [báo cáo v5](07-seo-aeo-geo.md), nếu `seo_report.autoDeliveryHeld` là `true`, CRM đã dừng tự gửi để biên tập viên kiểm tra. Đọc `delivery_status` để biết tình trạng giao hiện tại, kể cả sau khi người dùng gửi thủ công.

CRM gửi sự kiện `article.ready` cho bài mới viết xong và `article.updated` cho bài đã có trên website. Bài lỗi không phát webhook. Có thể xem mã lỗi và lý do trong CRM hoặc qua API trạng thái bài.

| `X-Article-Event` | Khi nào | Website làm gì |
|---|---|---|
| `article.ready` | Bài viết xong lần đầu, tự gửi hoặc bấm **Gửi bài** | Tạo bài, trả `id_post` |
| `article.updated` | Bấm **Gửi bản cập nhật** sau khi sửa bài trong CRM, hoặc gửi bản **Làm mới** của bài đã đăng | Ghi đè bài có mã `IdPost`, trả lại cùng `id_post` |

Thân yêu cầu của `article.updated` giống `article.ready`, thêm trường `IdPost` là mã bài website đã trả ở lần gửi đầu. Mỗi lần gửi bản cập nhật có `X-Event-Id` mới. Website chưa hỗ trợ thì trả HTTP 400: CRM dừng ngay, không gửi lại và không bao giờ tạo bài mới thay cho bản cập nhật. Code nhận bài cấp trước ngày có `article.updated` đã trả 400 cho sự kiện lạ nên không sinh bài trùng; cần lấy code mới ở **Website → Hướng dẫn** và viết hàm `crm_update_article` (PHP) hoặc `updateArticle` (Laravel) để nhận bản cập nhật.

- Kiểm tra [chữ ký webhook](#webhook) trước khi xử lý. Ghi nhận `X-Event-Id` để tránh đăng trùng khi CRM gửi lại.
- Nội dung là mảng một bài gồm `Title`, `SeoTitle`, `Content`, `Slug`, `Desc`, `Description`, `Keywords[]`, có thể kèm `FocusKeyword` và `PublishAt`. Ảnh đại diện nằm ở `Image: {Url, Alt}`. Mảng `Images[]` nếu có chứa tên tệp `FileName`, địa chỉ `Url` và dữ liệu WebP dạng Base64. Xem [cách lưu ảnh trên website](06-tao-anh.md#61-lưu-ảnh-từ-webhook-trên-website).
- `PublishAt` là giờ hẹn đăng hoặc thời điểm bấm **Gửi bài** lần đầu. Bài viết ngay có tự gửi và lịch chỉ hẹn giờ bắt đầu viết qua API đều không kèm `PublishAt`. Website nhận bài có thể lưu làm bản nháp.
- Sau khi lưu xong, trả HTTP 2xx và JSON `{"success":true,"id_post":123}`. `id_post` là số nguyên dương an toàn hoặc chuỗi 1–160 ký tự không có ký tự điều khiển. Phản hồi tối đa 64 KiB. Khi nhận lại sự kiện đã lưu, trả cùng mã bài.
- Nếu giao lỗi hoặc thiếu xác nhận hợp lệ, CRM tự gửi tối đa 4 lần tính cả lần đầu. Khoảng chờ mặc định 5 phút, cấu hình ở **Cài đặt → Vận hành** bằng `webhookRetryMinutes` (1–1.440 phút). Mã sự kiện giữ nguyên. Lỗi cấu hình như thiếu khóa, URL sai hoặc địa chỉ bị chặn sẽ dừng ngay.
- Danh mục liên kết dùng `GET {content_catalog_url}` riêng. CRM không gửi thông tin xác thực và không theo chuyển hướng. Giới hạn 5 MiB, 2.000 mục, 15 giây.

URL danh mục phải trả HTTP 200 với `Content-Type: application/json`. Nội dung là một mảng hoặc `{items: [...], total?: số_mục, next_cursor?: null}` chứa toàn bộ danh mục, không phân trang. Mỗi mục dùng định dạng đầy đủ:

```json
[
  {
    "id": "hoc-lai-xe",
    "url": "https://example.com/hoc-lai-xe",
    "title": "Học lái xe",
    "summary": "Hướng dẫn học lái xe cho người mới",
    "categories": ["Hướng dẫn"]
  }
]
```

CRM cũng nhận định dạng website cũ:

```json
[
  { "slug": "hoc-lai-xe", "name": "Học lái xe", "desc": "Hướng dẫn học lái xe cho người mới" }
]
```

Với định dạng cũ, `slug` là mã nội dung và một đoạn đường dẫn. CRM ghép `/<slug>` từ gốc của URL danh mục, giữ giao thức và cổng; ví dụ `https://example.com/crm/script.php` tạo URL bài `https://example.com/hoc-lai-xe`. Website có đường dẫn khác, như `/tin/slug.html`, cần trả định dạng đầy đủ với `url` chính xác. `summary`, `categories` và `desc` có thể bỏ qua, mặc định là chuỗi rỗng hoặc mảng rỗng.

Mã `id` hoặc `slug` dài 1–160 ký tự, bắt đầu bằng chữ hoặc số ASCII và chỉ gồm chữ, số, `.`, `_`, `:`, `-`. Tiêu đề tối đa 300 ký tự; tóm tắt tối đa 1.200 ký tự; tối đa 10 danh mục, mỗi tên tối đa 120 ký tự. Các trường văn bản không chứa HTML hoặc ký tự điều khiển. Không được trùng mã nội dung hoặc URL, và URL phải thuộc website đã khai báo. Quy tắc định dạng cũ áp dụng khi CRM đọc URL danh mục; API `POST /v1/site-content` vẫn dùng định dạng đầy đủ.

## A7. Cách kiểm tra tích hợp

1. Chạy [kiểm thử API](../packages/core/test/public-api.test.ts), [worker](../packages/core/test/jobs.test.ts) và [giao bài](../packages/core/test/deliveries.test.ts) với MySQL **riêng cho kiểm thử**. Lệnh `pnpm test:db` tạo lại cơ sở dữ liệu đích.
2. Trên trang quản trị thử nghiệm, kiểm tra widget đọc được model, tạo bản xem trước, điền form và tải ảnh. Kiểm tra sai `Origin` bị từ chối và trang khác không đọc được bản xem trước của website này.
3. Thử hẹn giờ qua API máy chủ. Kiểm tra chữ ký webhook trước khi xử lý, lưu bài và ảnh một lần theo `X-Event-Id`, trả lại cùng `id_post` nếu nhận lại sự kiện.

# Phần B. API nội bộ của CRM cũ

Phần dưới ghi lại `node_service` cũ để đối chiếu. Các endpoint nội bộ và giới hạn cũ không phải hợp đồng cho website tích hợp với CRM hiện tại. Khi tích hợp, dùng phần A.

Tiền tố `/api/crm`. Quyền: **A** là root hoặc đối tác trong nhóm của mình, **R** chỉ root, **C** khách cá nhân.

| Nhóm | Endpoint | Quyền |
|---|---|---|
| Đăng nhập | POST `/login`, `/login/verify`, `/login/resend` | Công khai |
| Phiên | GET `/session`, `/session/bootstrap`; POST `/logout`, `/password` | A C |
| | POST `/session/authorize` | A |
| Tài khoản | GET, PATCH `/account`; POST `/account/email/start`, `/resend`, `/verify`; DELETE `/account/devices[/:id]` | A C |
| Đối tác | GET, POST `/partners`; PATCH `/partners/:id`; POST `/partners/:id/password` | R |
| Khách hàng | GET, POST `/customers`; PATCH, DELETE `/customers/:id`; POST `/customers/bulk-delete` | A |
| | GET `/customers/:id/models`, `/customers/:id/usage`; POST `/customers/:id/credits/:job_id/settle` | A |
| Website | GET, POST `/websites`; PATCH, DELETE `/websites/:id`; POST `/websites/bulk-delete` | A C |
| | POST, DELETE `/websites/:id/token`; PUT `/websites/:id/signing-key`; POST `/websites/:id/webhook-secret`, `/websites/:id/content-catalog/check` | A C |
| Cá nhân | GET `/personal/plan`; PUT, DELETE `/personal/connection`; PUT `/personal/websites/:id/widget-key` | Chỉ C |
| | GET `/personal/jobs[/:id]`; DELETE `/personal/schedules/:id` | Chỉ C |
| Bài viết | POST `/jobs`, `/schedules`, `/jobs/:id/send`, `/jobs/bulk-delete`; DELETE `/jobs/:id` | A C |
| | GET `/jobs`, `/jobs/:id`, `/jobs/:id/pdf`, `/jobs/events` (SSE), `/article-groups`; POST `/jobs/:id/rewrite` | A |
| Báo cáo | GET `/dashboard`, `/dashboard/runtime`, `/dashboard/calendar` | A |
| Giao bài | GET `/deliveries[/:id]`; POST `/deliveries/:id/retry`; DELETE `/deliveries/:id` | A |
| AI | GET, POST `/providers`; PATCH `/providers/:provider`; POST `/providers/:provider/check` | A |
| | POST `/providers/:provider/models`; PATCH, DELETE `.../models/:model`; POST `.../models/:model/ping` | A |
| Giá | GET, POST `/prices`; DELETE `/prices/:id`; POST `/prices/bulk-delete`, `/prices/sync-xai` | A |
| Cài đặt | GET, PUT `/settings`, `/settings/smtp`, `/settings/keywords`; POST `/settings/smtp/test` | A |
| Từ khóa | GET, POST `/keyword-analyses`; GET `/keyword-analyses/:id`; POST `/keyword-analyses/:id/cancel`; GET `/keywords/options` | A |
| Bộ tích hợp | GET `/integrations`, `/integrations/:platform/:version/download` | A C |

Ngoài ra có `GET /health`.

## Giới hạn dữ liệu nhập

| Trường | Giới hạn |
|---|---|
| Độ dài bài | 600–2.500 từ |
| Từ khóa / giọng văn / phong cách | 500 / 240 / 500 ký tự |
| Hướng dẫn thêm | 4.000 ký tự |
| Base URL / API key / model (key riêng) | 500 / 2.048 / 160 ký tự |
| Ngôn ngữ đích | Tối đa 10 |
| Nội dung gốc để dịch | 120.000 ký tự |
| Mật khẩu | 12–256 ký tự |
| Yêu cầu đang chờ mỗi khách | 100 |
| Xóa nhiều | 100 mục mỗi lần |

## Chấm SEO

Điểm tính từ 7 tiêu chí, trọng số bằng nhau:

1. Có tiêu đề.
2. Có mô tả.
3. Đề mục bắt đầu từ H2, không nhảy cấp, không trùng.
4. Không có đoạn lặp nguyên văn.
5. Slug hợp lệ, tối đa 75 ký tự.
6. Số từ đạt 85–115% yêu cầu.
7. Đoạn dài nhất không quá 90 từ.

12 tiêu chí về từ khóa và độ dài metadata chỉ để tham khảo. Mã nguồn: `src/worker/seo.ts`.

## Prompt

Tất cả nằm trong `src/worker/provider.ts`: chính sách biên tập (dòng 251), viết bài (269), dàn ý (284), sửa SEO (293), dịch (304), ngôn ngữ đầu ra (365). Prompt phân loại từ khóa ở `src/keywords/worker.ts:16`.
