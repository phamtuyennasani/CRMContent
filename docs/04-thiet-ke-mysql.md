# Thiết kế dữ liệu MySQL

Bản mới dùng MySQL thay cho MongoDB. Schema nằm ở [packages/db/migrations/0001_schema.sql](../packages/db/migrations/0001_schema.sql), gồm 35 bảng.

Schema đã được nạp và chạy thử trên một MySQL 8.4.13 tạm, dữ liệu giả. **Chưa thử với dữ liệu thật** và chưa viết script chuyển dữ liệu.

## 1. Yêu cầu máy chủ

- **MySQL 8.4 LTS**, tối thiểu 8.0.17. **Không dùng MariaDB hay MySQL 5.7**: schema cần chỉ mục trên mảng JSON, còn hàng đợi cần `SKIP LOCKED`. Kiểm tra điều này trước khi thuê hosting.
- Giữ `STRICT_TRANS_TABLES` trong `sql_mode`.
- Mỗi kết nối đặt `time_zone = '+00:00'`, charset `utf8mb4` và mức cô lập `READ COMMITTED`.
- Thư viện đề xuất: `mysql2` và Kysely. File SQL là nguồn gốc của schema, kiểu TypeScript sinh từ database.

## 2. Những quyết định chính

| Quyết định | Lý do |
|---|---|
| Mỗi bản bàn giao một database, không có tầng đối tác | Chỉ có [hai chế độ bàn giao](05-che-do-ban-giao.md). Truy vấn không phải lọc theo nhóm ở mọi nơi |
| Khóa ngoại kép `(customer_id, site_id)` | Bài viết của khách này không thể trỏ sang website của khách khác |
| Tách nội dung bài khỏi bảng `jobs` | Danh sách không còn phải đọc toàn bộ nội dung. Nội dung ở `articles`, đầu vào dài ở `job_inputs`, kết quả từng bước ở `job_progress` |
| Nhóm bài có bảng riêng `article_groups` | Bản cũ phải quét mọi bài để dựng nhóm |
| Gộp lần gọi AI của bài viết và từ khóa vào `ai_calls` | Báo cáo chi phí chỉ đọc một bảng |
| Tiền và Credit dùng `DECIMAL` | Không sai số. Thư viện trả về chuỗi, tính bằng Decimal.js |
| Gói `unlimited`, cột `jobs.auto_deliver`, nhiều key AI cho mỗi khách | Phục vụ các [chế độ bàn giao](05-che-do-ban-giao.md) |
| `ai_providers` chỉ có tên, Base URL, key và giới hạn gọi | Chỉ còn một loại API tương thích OpenAI |
| Giá model là cột riêng, có `pricing_mode` | Chỉ dùng ở chế độ `company`. Hai cách nhập: In/Out riêng hoặc một giá chung; model ảnh tính theo mỗi ảnh. Database từ chối giá nhập thiếu hoặc lẫn hai cách |
| Ảnh có bảng `article_images` (tối đa 3 mỗi bài) và `media_files` | File nằm trên đĩa. Xóa bài không xóa file ảnh đã gửi cho website. Xem [tạo ảnh](06-tao-anh.md) |
| Giữ JSON cho dữ liệu chỉ đọc nguyên khối | Báo cáo SEO, dàn ý, nguồn nghiên cứu, cài đặt |

**Hai thay đổi so với bản cũ:**

- **Xóa bài không còn làm mất chi phí AI.** Bản cũ xóa luôn lịch sử gọi AI nên báo cáo bị hụt. Bản mới chỉ bỏ liên kết với bài.
- **Không có bảng cho chữ ký trình duyệt**, theo đề xuất "bỏ cơ chế trình duyệt ký từng yêu cầu" ở tài liệu 01, mục 9. Nếu bạn muốn giữ cơ chế này, cần thêm khóa trình duyệt vào `sessions`, `otp_challenges`, `trusted_devices` và một bảng chống dùng lại.

## 3. Thay thế các tính năng của MongoDB

| MongoDB | MySQL |
|---|---|
| `findOneAndUpdate` để nhận việc | `SELECT … FOR UPDATE SKIP LOCKED` rồi `UPDATE` trong cùng transaction |
| Change stream báo thay đổi cho giao diện | Bảng `realtime_events`; API đọc mỗi 1–2 giây rồi đẩy qua SSE |
| TTL index tự xóa bản ghi hết hạn | Cột `expires_at`; worker dọn định kỳ theo lô |
| Unique index có điều kiện | Cột sinh tự động: `verified_email`, `active_cache_key`, `default_for` |
| Tăng `relation_version` để khóa khách hàng | `SELECT … FROM customers … FOR UPDATE` |
| Bảng `partner_sites` tra token sang database | Không cần, vì chỉ có một database |

## 4. Quy tắc bắt buộc khi viết mã

1. **Truy vấn nhận việc phải đi đúng chỉ mục `(status, available_at, id)`**, không thêm `IN (…)` hay cách sắp xếp khác. Nếu MySQL phải tự sắp xếp, một worker sẽ khóa hết hàng đợi và worker thứ hai không thấy việc nào.
2. **Giữ hạn mức:** khóa dòng khách hàng trước, sau đó mới cộng hạn mức đã dùng, rồi ghi `quota_reservations` và `jobs` trong cùng transaction.
3. **Cập nhật khi đang xử lý** phải kèm `lease_token` và `lease_expires_at > NOW(3)`. Không có dòng nào khớp nghĩa là worker khác đã tiếp quản, phải dừng.
4. **Không gọi AI hay webhook trong transaction.**
5. **Luôn truyền đủ giá trị ENUM khi thêm dòng.** MySQL không báo lỗi khi thiếu cột ENUM bắt buộc mà tự lấy giá trị đầu tiên. Vì vậy `users.role` đặt `customer` lên đầu: thiếu vai trò sẽ bị từ chối, không thành quản trị.
6. **Luôn kiểm tra `expires_at` trong truy vấn.** Bản ghi hết hạn vẫn nằm trong bảng cho tới lượt dọn.
7. **Đọc `realtime_events` phải lùi lại vài giây và bỏ trùng theo `id`.** Transaction có `id` nhỏ hơn có thể commit sau, nên chỉ đọc `id > lần trước` sẽ sót.
8. **Transaction bị deadlock (lỗi 1213) thì chạy lại từ đầu**, tối đa vài lần.
9. **Danh sách không lấy** nội dung bài, và phân trang bằng `(created_at, id)`.
10. Từ tìm kiếm trong `site_contents` cắt còn 64 ký tự trước khi lưu. Dài hơn sẽ bị MySQL từ chối.

## 5. Đã kiểm tra

| Kiểm tra | Kết quả |
|---|---|
| Nạp schema, kể cả vào database đang để `latin1` | Đủ 35 bảng, đều `utf8mb4` |
| 8 tiến trình song song nhận 40 bài | 40 bài, không trùng |
| 40 yêu cầu song song với hạn mức 5 bài | Giữ đúng 5 |
| Bài của khách này trỏ sang website của khách khác | Bị chặn |
| Trùng mã yêu cầu, trùng email đã xác minh, hai lượt từ khóa giống nhau cùng chạy | Bị chặn |
| Xóa bài | Chi phí và hạn mức đã dùng còn nguyên |
| Xóa bản gốc đang có bản dịch, website còn bài, model đang có trong gói | Bị chặn |
| Danh sách, nhận việc, tìm liên kết nội bộ với 20.000 bài và 5.000 trang | Đều dùng chỉ mục |
| Tìm "bai viet", "dat ve" | Ra "bài viết", "Đặt vé" |

## 6. Chuyển dữ liệu cũ

### 6.1 Phải giữ nguyên giá trị

- `ENCRYPTION_KEY` và mọi chuỗi đã mã hóa.
- Id của khách hàng, website, bài viết và lần giao (`X-Event-Id`).
- `sites.token_hash`, `signing_public_key`, khóa webhook. Website khách không phải cài lại.
- `password_hash`. Người dùng giữ mật khẩu cũ.

### 6.2 Bảng đối chiếu

| MongoDB | MySQL | Lưu ý |
|---|---|---|
| `partners`, `partner_sites` | Không chuyển | Database gốc chuyển thành một bản cài `company`. Nếu đang có đối tác hoạt động, database của mỗi đối tác thành một bản cài riêng và cần tên miền CRM riêng |
| `customers` | `customers`, `customer_models`, `customer_ai_connections` | `allowed_models` và `personal_ai` tách bảng |
| `users` | `users` | Tài khoản thiếu `role` đang được coi là root: liệt kê để bạn xác nhận trước khi cho làm `admin` |
| `sites` | `sites`, `site_widget_keys` | |
| `site_content` | Không chuyển | Đồng bộ lại từ website có URL danh mục; website chỉ đẩy qua API thì phải chuyển hoặc đẩy lại |
| `jobs` | `article_groups`, `jobs`, `job_inputs`, `job_progress`, `articles` | `auto_deliver` bật với bài `scheduled`, tắt với bài còn lại. Trạng thái cũ `completed` thành `ready`. Bài chưa có nhóm thì tạo nhóm theo bài nguồn |
| `ai_attempts`, `keyword_attempts` | `ai_calls` | Điền khách hàng và website từ bài |
| `quota_reservations` | `quota_reservations` | Thiếu `quota_mode` là `articles`, số lượng 1 |
| `webhook_deliveries`, `webhook_attempts` | `deliveries`, `delivery_attempts` | |
| `ai_providers`, `ai_models`, `model_prices` | Cùng tên | Model thiếu `upstream_model` thì lấy chính mã model. OpenAI, Anthropic, xAI cũ phải điền Base URL tương thích OpenAI, chuyển key từ env vào database và thử lại từng model. Giá cũ dạng `total` thành `total`, dạng `input`/`output` thành `split`; giá riêng cho token cache và ngữ cảnh dài không chuyển |
| `keyword_analyses`, `keyword_quota_reservations` | `keyword_analyses`, `keyword_quota` | |
| `runtime_settings`, `crm_mail_settings`, `keyword_settings` | `settings` | Ba mục: `runtime`, `smtp`, `keywords` |
| `service_security` | `system_meta` | Dùng để kiểm tra `ENCRYPTION_KEY` trước khi chạy |
| Phiên đăng nhập, OTP, thiết bị tin cậy, chống dùng lại, nhịp worker | Không chuyển | Mọi người đăng nhập lại một lần |

### 6.3 Các bước

1. Viết script chỉ đọc MongoDB, ghi vào MySQL trống. Chạy lại nhiều lần được.
2. Chạy thử trên bản sao. Dòng không hợp lệ ghi ra báo cáo, không tự sửa.
3. Đối chiếu số dòng từng bảng, tổng hạn mức và Credit từng khách trong tháng, tổng chi phí AI, và giải mã thử từng khóa.
4. Ngày chuyển: dừng worker cũ, chờ các bài đang viết và đang giao xong, khóa ghi API cũ.
5. Chạy script lần cuối, đối chiếu, chuyển tên miền, bật worker mới.
6. Giữ MongoDB ở chế độ chỉ đọc để quay lại nếu cần. Sau khi bản mới đã nhận bài, quay lại sẽ mất các bài mới đó.
