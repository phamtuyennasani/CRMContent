# API và hợp đồng tương thích

Tài liệu kỹ thuật đi kèm [01-phan-tich-he-thong-cu.md](01-phan-tich-he-thong-cu.md). Đường dẫn file tính từ `/Users/phamtuyen/Sites/localhost/node_service`.

- **Phần A** phải giữ nguyên từng byte. Website khách đã cài đặt theo các quy ước này, sai một ký tự là mất kết nối.
- **Phần B** là API nội bộ của CRM, được phép thiết kế lại.

# Phần A. Hợp đồng với website khách

## A1. Quy tắc chung khi viết lại

- Giữ cùng tên miền CRM mà khách đã cấu hình.
- Không chuyển hướng trên `/v1` và `/widget` (kể cả thêm hoặc bớt dấu `/` cuối). Widget và client PHP từ chối mọi phản hồi 3xx.
- Kiểm tra chữ ký trên **nội dung thô** và **đường dẫn kèm query gốc**, trước khi framework xử lý.
- Phần kiểm tra đăng nhập, CSRF, CSP của CRM không áp dụng cho `/v1` và `/widget`.
- Phản hồi lỗi cũng phải có header CORS. Bản cũ thiếu ở lỗi 429/503 toàn cục nên widget chỉ báo lỗi mạng.
- Giữ `ENCRYPTION_KEY`, định dạng mã hóa AES-256-GCM `nonce.tag.cipher` (base64url) và `token_hash`. Quy tắc đặt tên database đối tác chỉ cần khi đọc MongoDB để chuyển dữ liệu.
- Lỗi luôn có dạng `{"error": {"code", "message", "details?"}}`. Giữ nguyên `code`.

## A2. API máy chủ gọi máy chủ

Header bắt buộc: `Authorization: Bearer <site token>` và `X-Site-Proof`.

| Method | Đường dẫn | Ghi chú |
|---|---|---|
| POST | `/v1/article-jobs` | Cần `Idempotency-Key`. `mode`: `scheduled` hoặc `preview`. Trả 202 |
| GET | `/v1/article-jobs/:job_id` | Trạng thái |
| GET | `/v1/article-jobs/:job_id/result` | 200 mảng bài, 202 đang chạy, 409 lỗi hoặc đã hủy |
| GET | `/v1/models` | Model theo gói, kèm mức giữ Credit |
| GET | `/v1/usage?date=` | Hạn mức |
| GET | `/v1/articles` | `from, to, q, cursor, limit` ≤100 |
| GET | `/v1/schedules` | Thêm `status`, mặc định `scheduled` |
| PATCH | `/v1/schedules/:job_id` | Cần `If-Match: "<version>"`. Thiếu trả 428, cũ trả 412. Trả `ETag` |
| DELETE | `/v1/schedules/:job_id` | 204, gọi lại vẫn 204 |
| POST | `/v1/articles/:article_id/rewrites` | Chỉ bài `ready` |
| POST, GET | `/v1/site-content` | Lô 1–100 mục |
| DELETE | `/v1/site-content/:id` | |

Danh sách trả `{data, next_cursor}`. Ngày tính theo giờ +07:00.

**Nên nới lỏng:** chấp nhận `DELETE` có `Content-Type: application/json` và nội dung rỗng. Bản cũ trả 400, nên gọi hủy lịch bằng HTTP client của Laravel sẽ lỗi.

## A3. API widget gọi từ trình duyệt

| Method | Đường dẫn | Xác thực |
|---|---|---|
| GET | `/v1/widget/:site_id/models` | `X-Widget-Expires`, `X-Widget-Signature` |
| POST | `/v1/widget/:site_id/previews` | `X-Site-Proof`, `Idempotency-Key` và hai header trên |
| GET | `/v1/widget/:site_id/previews/:job_id` | `X-Widget-Read-Token` |
| GET | `/v1/widget/:site_id/previews/:job_id/result` | `X-Widget-Read-Token` |
| OPTIONS | 4 đường dẫn trên | 204, `Max-Age` 600 |

- `Origin` phải khớp chính xác host và cổng của tên miền website trong CRM, bắt buộc HTTPS ở production.
- Nội dung POST không nhận trường lạ. Các trường hợp lệ: `model, keyword, tone, style, length, instructions, use_research, provider, base_url, api_key, keyAI, key_mode, expected_quota, exclude_content_ids, languages, locale, translation_source, article_ref, translation_of_job_id, widget_key`.
- `GET models` trả: `key_mode, data[], grant_expires_at, quota_mode, credit_value_vnd, credits, proof_required, widget_key`.
- `POST previews` trả: `job_id, status, version, read_token` và các trường nhóm, ngôn ngữ.

**Khi chỉ còn một loại API tương thích OpenAI:**

- Nhận thêm hai trường tùy chọn `generate_images`, `image_model`. `GET models` trả thêm `image_models`.
- Vẫn nhận trường `provider`. Widget và gói Laravel hiện gửi `openai-compatible` kèm `base_url` nên không bị ảnh hưởng.
- Website tự viết mã có thể đang gửi `provider: openai`, `xai` hoặc `anthropic` kèm `api_key` mà không có `base_url`. Trường hợp này dùng địa chỉ tương thích OpenAI chính thức của hãng đó.
- Gói "Không giới hạn" trả về giống gói theo số bài không có số dư, để widget bản cũ vẫn đọc được.

## A4. Chữ ký

`token_hash = sha256_hex(site_token)`. Khi dùng làm khóa HMAC, khóa là **chuỗi hex 64 ký tự**, không phải 32 byte.

| Chữ ký | Chuỗi ký (nối bằng `\n`) | Thuật toán |
|---|---|---|
| URL widget | `widget`, site, origin, expires | HMAC-SHA256 hex, hạn tối đa 3.600 giây |
| `read_token` | `widget-read`, site, customer, origin, job | HMAC-SHA256 hex |
| Webhook | timestamp, event, eventId, jobId, clientRequestId, body | `sha256=` + HMAC-SHA256 hex |
| `X-Site-Proof` | 11 dòng bên dưới | ECDSA P-256 SHA-256, DER, base64url không đệm |

Chuỗi ký của `X-Site-Proof`:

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

- Header có dạng `created.nonce.signature`, `nonce` là 32 ký tự hex dùng một lần.
- Thời gian chấp nhận: trễ tối đa 60 giây, sớm tối đa 10 giây.
- Gửi lại cùng `Idempotency-Key` và cùng nội dung thì trả về yêu cầu cũ. Khác nội dung trả 409.

Mã nguồn đối chiếu: `src/site-proof.ts:45`, `src/widget-access.ts:46`, `src/worker/webhook.ts:85`.

## A5. Script nhúng

| Thành phần | Giá trị |
|---|---|
| Widget | `GET /widget/v1/ai-writer.js?site=&expires=&signature=` |
| Chấm SEO | `GET /widget/v1/seo-score.js` |
| Global | `window.AIWriter.mount(config)` trả `{destroy}`; `window.SeoScore.evaluate(...)` |
| Thuộc tính script | `data-authorize-url`, `data-csrf-token` |
| CSS và sự kiện | Class `.crm-ai-launch`; sự kiện `crm-ai:article-group` trên form |
| Cấu hình | `mount, form, fields, languages, fieldsByLocale, customStyle, customClass, endpoint, modelsEndpoint, keyMode, provider, base_url, api_key, model, models, defaults` |
| Tên trường cũ vẫn nhận | `Desction`, `Từ khóa`, `apiKey`, `key_mode`, `authMode` |

Widget gọi `POST {data-authorize-url}` trên website khách với `{body, id}` và nhận `{proof}`.

Mã nguồn widget nằm ở `apps/widget` (giữ nguyên mã bản cũ). `pnpm dev` và `pnpm build` tự đóng gói vào `apps/crm/public/widget/v1/`. Khác bản cũ một điểm: bài có ảnh thì widget giữ thẻ `<img>` trỏ vào `/media/` của chính CRM, mọi ảnh khác vẫn bị loại.

## A6. Webhook gửi về website

- Header: `X-Article-Event`, `X-Event-Id`, `X-Job-Id`, `X-Client-Request-Id`, `X-Timestamp`, `X-Signature`.
- **`article.ready`**
  - Nội dung là mảng một bài gồm `Title, SeoTitle, Content, Slug, Desc, Description, Keywords[], FocusKeyword?, PublishAt?`. Ảnh đại diện vẫn ở `Image: {Url, Alt}`. Khi có ảnh sẵn sàng, `Images[]` chứa tên tệp `FileName`, địa chỉ gốc `Url` và dữ liệu WebP dạng Base64 của ảnh đại diện và các ảnh trong bài. Dùng `Url` để tìm ảnh trong bài và `FileName` để lưu tệp trên website. Xem [cách lưu ảnh trên website](06-tao-anh.md#61-lưu-ảnh-từ-webhook-trên-website).
  - Thành công khi HTTP 2xx **và** JSON `{"success": true, "id_post": ...}`, phản hồi tối đa 64 KB.
  - Gửi tối đa 4 lần, cách nhau 5 phút (Cài đặt → Vận hành, khóa `webhookRetryMinutes`, 1–1.440 phút). `X-Event-Id` giữ nguyên qua mọi lần gửi.
  - `PublishAt` có khi bài có giờ hẹn đăng, hoặc là thời điểm bấm **Gửi bài** lần đầu. Bài "Viết ngay" bật tự gửi không có `PublishAt`: website lưu bản nháp.
  - URL webhook không hợp lệ hoặc trỏ vào mạng nội bộ thì báo lỗi ngay, không tự gửi lặp.
- **`article.failed`**
  - Nội dung là `{"error": {"code", "message"}}`, chỉ cần HTTP 2xx.
  - Chỉ gửi lại khi HTTP 408, 425, 429, 5xx hoặc lỗi kết nối; chờ tăng dần từ 2 giây, theo `Retry-After` nếu có; tối đa 5 lần (khóa `webhookFailedMaxAttempts`).
- **Danh mục liên kết:** CRM gọi `GET {content_catalog_url}`, không xác thực, không theo chuyển hướng, tối đa 5 MB, 2.000 mục, 15 giây.

## A7. Cách kiểm tra bản mới

0. `packages/core/test/public-api.test.ts` gọi API đúng như gói PHP: Bearer token, `X-Site-Proof` ký ECDSA P-256 trên nội dung thô, Idempotency-Key, If-Match, CORS và quyền widget.
1. Chạy lại các test có sẵn với server mới: `widget-access`, `public-security`, `delivery-contract`, `webhook-ack`, `widget*`.
2. Cài đúng bản đang phát hành (kit Laravel 1.0.13, PHP 1.2.8) vào một website thử và chạy đủ luồng viết, dịch, đặt lịch, nhận webhook.

# Phần B. API nội bộ của CRM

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
