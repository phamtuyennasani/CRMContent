# Thiết kế dữ liệu MySQL

Bản mới dùng MySQL thay cho MongoDB. [Các migration](../packages/db/migrations) tạo 38 bảng, tính cả `schema_migrations`.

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
| Ảnh có bảng `article_images` và `media_files` | Vị trí 0 dành cho ảnh đại diện, vị trí 1–5 dành cho ảnh trong bài. File nằm trên đĩa. Xóa bài không xóa file ảnh đã gửi cho website. Xem [tạo ảnh](06-tao-anh.md) |
| Mỗi cặp website và mã yêu cầu trong `keyword_requests` trỏ đến đúng một lượt phân tích | Gửi lại cùng mã vẫn tìm được lượt cũ, kể cả khi lượt đó được dùng lại từ bộ nhớ đệm |
| `ai_calls.budget_tokens` và thời điểm gọi | Khóa dòng nhà cung cấp khi giữ lượt để các worker dùng chung giới hạn song song, yêu cầu và token trong 60 giây gần nhất |
| `otp_challenges` phân biệt `login`, `change_email` và `password_reset` | Liên kết khôi phục chỉ lưu dưới dạng băm, mã OTP gắn với từng liên kết. Lúc đổi mật khẩu, CRM kiểm tra lại hạn, thu hồi mã, phiên và thiết bị tin cậy trong cùng giao dịch |
| `credit_topups` và `quota_reservations.extra_amount` | Mỗi lần khách mua thêm hoặc công ty trừ bớt là một dòng, không sửa dòng cũ. `extra_amount` là phần của khoản giữ lấy từ Credit mua thêm; hạn mức gói và giới hạn ngày chỉ tính `amount - extra_amount`. Số dư = tổng `credits` trừ `extra_amount` đang giữ hoặc đã dùng. `request_id` chống cộng trùng khi gửi lại. `jobs.use_extra_credits` ghi người viết có cho bài đó lấy Credit mua thêm hay không |
| `subscription_plans`, `subscriptions` và `quota_reservations.subscription_id` | Gói có thời hạn thay cho hạn mức theo tháng. `subscription_plans` là danh mục; mỗi lần đăng ký chép nguyên nội dung gói vào `subscriptions`, nên sửa hoặc xóa gói không đổi gói khách đang dùng. Gói có hiệu lực trong `[starts_at, ends_at)`, các gói của một khách không chồng nhau. Hạn mức cộng theo `subscription_id`; `request_id` chống đăng ký trùng. `auto_renew` ở lượt cuối cùng thì hết hạn tạo lượt mới cùng nội dung, `renewed_from` trỏ về lượt trước và là khóa duy nhất nên không gia hạn trùng. Các cột `daily_limit`, `monthly_limit`, `credit_value_vnd` của `customers` và bảng `customer_models` không còn dùng, giữ lại để quay về bản cũ được |
| `subscription_plans.price_vnd`, `subscriptions.price_vnd` và `subscription_payments` | Giá chép theo từng lần đăng ký như nội dung gói; `NULL` là chưa đặt giá, không tính nợ. Mỗi lần nhận tiền, hoàn tiền hoặc sửa nhập nhầm là một dòng, không sửa dòng cũ; `request_id` chống ghi trùng. Doanh thu = tổng `amount_vnd`. Còn nợ = giá trừ tổng của `receive` và `correction`, nên hoàn tiền không làm khách nợ lại. Xóa khách thì `customer_id` của `subscription_payments` và `credit_topups` thành `NULL`, ghi chú bị xóa, số tiền còn nguyên cho báo cáo tháng cũ |
| `notifications` và `system_alerts` | Email thông báo ghi vào hàng đợi trước rồi mới gửi. `dedupe_key` là khóa duy nhất nên mỗi việc chỉ báo một lần dù CRM và worker cùng kiểm tra; `attempt_count` dùng để giữ chỗ trước khi gửi, tránh gửi trùng. `system_alerts` có một dòng cho mỗi loại sự cố, để biết lúc bắt đầu, lần báo gần nhất và lúc khắc phục |
| `article_revisions` và `articles.edited_at` | Mỗi lần sửa tay hoặc khôi phục chép bản đang có vào `article_revisions` trước khi ghi. Giữ bản cũ nhất (bản AI viết) và 19 bản mới nhất của mỗi bài. `articles.updated_at` là mã phiên bản để hai người cùng sửa không ghi đè nhau; `edited_at` là lần sửa tay gần nhất, so với giờ giao để biết website còn giữ bản cũ |
| `articles.id_post`, `deliveries.target_id_post`, sự kiện `article.updated` và `job_inputs.refresh`, `update_id_post` | Mã bài trên website lưu theo bài nên vẫn còn khi lịch sử giao bị dọn. Lượt giao có `target_id_post` luôn gửi `article.updated` kèm `IdPost` để website ghi đè, không bao giờ tạo bài mới. Bài làm mới (`refresh = 1`) giữ slug của bài nguồn và mang sẵn mã bài cần ghi đè trong `update_id_post` |
| Giữ JSON cho dữ liệu chỉ đọc nguyên khối | Báo cáo SEO, dàn ý, nguồn nghiên cứu, cài đặt |

**Hai thay đổi so với bản cũ:**

- **Xóa bài không còn làm mất chi phí AI.** Bản cũ xóa luôn lịch sử gọi AI nên báo cáo bị hụt. Bản mới chỉ bỏ liên kết với bài.
- **Không có bảng cho chữ ký trình duyệt**, theo đề xuất "bỏ cơ chế trình duyệt ký từng yêu cầu" ở tài liệu 01, mục 9. Nếu bạn muốn giữ cơ chế này, cần thêm khóa trình duyệt vào `sessions`, `otp_challenges`, `trusted_devices` và một bảng chống dùng lại.

## 3. Thay thế các tính năng của MongoDB

| MongoDB | MySQL |
|---|---|
| `findOneAndUpdate` để nhận việc | `SELECT … FOR UPDATE SKIP LOCKED` rồi `UPDATE` trong cùng transaction |
| Change stream báo thay đổi cho giao diện | Worker dọn sự kiện trong `realtime_events` cũ hơn 24 giờ, mỗi lượt tối đa 10 lô, mặc định 1.000 dòng mỗi lô |
| TTL index tự xóa bản ghi hết hạn | Cột `expires_at`; worker dọn định kỳ theo lô |
| Unique index có điều kiện | Cột sinh tự động: `verified_email`, `active_cache_key`, `default_for` |
| Tăng `relation_version` để khóa khách hàng | `SELECT … FROM customers … FOR UPDATE` |
| Bảng `partner_sites` tra token sang database | Không cần, vì chỉ có một database |

### Lưu bài và lịch sử giao

Mặc định tắt cả hai thời hạn lưu. Khi bật, worker kiểm tra theo chu kỳ mặc định 60 phút. Xóa bài sẽ xóa cả lịch sử giao theo khóa ngoại, kể cả khi thời hạn lưu lượt giao dài hơn hoặc đang tắt. Màn hình xác nhận và kết quả dọn đều tính cả số lượt giao bị xóa theo bài. Bài có ảnh chờ xử lý, bản dịch, bản viết lại chưa xong, lượt giao đang chờ hoặc hạn mức đang giữ sẽ được bỏ qua.

Nếu lịch sử giao hết hạn trước bài, worker đánh dấu `jobs.delivery_history_removed_at` trong cùng giao dịch xóa lượt giao. CRM chặn tạo sự kiện thay thế để tránh đăng trùng. Các dòng chi phí và hạn mức đã dùng vẫn còn sau khi xóa bài.

### Đối soát dữ liệu trước nâng cấp

Các truy vấn sau chỉ đọc dữ liệu. Dùng kết nối MySQL có múi giờ UTC như CRM. Migration không tự hoàn lượt hoặc Credit cũ. Truy vấn đầu tìm khoản giữ của bài đã mất hoặc đã kết thúc và loại các lần tạo lại ảnh còn đang chạy. Dòng có `pending_reason` có thể là khoản chờ đối soát hợp lệ.

```sql
SELECT q.id, q.customer_id, q.job_id, q.charge_key, q.quota_mode, q.amount,
       q.quota_day, q.pending_reason, j.status AS job_status
FROM quota_reservations q
LEFT JOIN jobs j ON j.id = q.job_id AND j.customer_id = q.customer_id
WHERE q.status = 'reserved'
  AND (j.id IS NULL OR j.status IN ('ready', 'failed', 'canceled'))
  AND NOT EXISTS (
    SELECT 1 FROM article_images i
    WHERE i.job_id = q.job_id AND i.status IN ('queued', 'generating')
      AND q.charge_key = CONCAT('image:', i.id, ':', i.regenerate_count)
  )
ORDER BY q.created_at, q.id;
```

Gán biến phiên `@reservation_id` bằng mã khoản giữ cần kiểm tra. Đối chiếu từng lượt gọi với hóa đơn nhà cung cấp. Nếu bài đã xóa, `ai_calls.job_id` có thể đã thành `NULL`. Khi đó chỉ mã tạo lại ảnh có chứa ID ảnh và số lần tạo mới đủ để nối với dữ liệu còn lại. Không suy ra chi phí bằng 0 từ kết quả rỗng.

```sql
SELECT q.id, q.customer_id, q.job_id, q.charge_key, a.id AS call_id,
       a.status, a.cost_source, a.requested_at, a.provider_response_id
FROM quota_reservations q
JOIN ai_calls a ON a.customer_id = q.customer_id AND a.key_mode = 'service'
  AND (
    (a.job_id = q.job_id AND (
      a.charge_key = q.charge_key
      OR (q.charge_key = 'images' AND a.charge_key = 'article' AND a.stage = 'image')
    ))
    OR (a.job_id IS NULL AND q.charge_key LIKE 'image:%' AND a.charge_key = q.charge_key)
  )
WHERE q.status = 'reserved' AND q.id = @reservation_id
ORDER BY a.requested_at;
```

Kiểm tra thêm lịch còn chờ có ngày giữ hạn mức lệch ngày viết ở Việt Nam. Khi điều chỉnh, kiểm tra lại hạn mức của gói phủ giờ mới.

```sql
SELECT j.customer_id, j.id, j.scheduled_at, q.charge_key, q.quota_day,
       DATE(j.scheduled_at + INTERVAL 7 HOUR) AS scheduled_day_vn
FROM jobs j
JOIN quota_reservations q ON q.job_id = j.id AND q.customer_id = j.customer_id
WHERE j.status = 'scheduled' AND q.status = 'reserved'
  AND q.quota_day <> DATE(j.scheduled_at + INTERVAL 7 HOUR);
```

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
11. **Migration phải giữ được bản CRM liền trước.** Khi deploy, bản cũ còn chạy trong lúc migration và là bản quay về nếu bản mới lỗi. Chỉ thêm bảng, cột cho phép NULL hoặc có giá trị mặc định. Muốn bỏ hay đổi nghĩa một cột thì làm ở lần deploy sau, khi không còn bản nào dùng. Riêng `0021_subscriptions` đổi `customers.quota_mode` của khách dùng hạn mức tháng: với chế độ `company`, muốn quay về bản trước 0021 phải khôi phục bản sao lưu.

## 5. Đã kiểm tra

| Kiểm tra | Kết quả |
|---|---|
| Nạp toàn bộ migration vào database trống rồi chạy lại | Đủ 43 bảng, lần chạy sau không tạo thêm bảng |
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
| `customers` | `customers`, `subscriptions`, `customer_ai_connections` | Hạn mức tháng và `allowed_models` thành một lượt đăng ký 30 ngày; `personal_ai` tách bảng |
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
