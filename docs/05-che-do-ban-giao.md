# Chế độ bàn giao

Cùng một bộ mã được bàn giao cho hai loại khách. Biến môi trường `CRM_MODE` quyết định CRM hiện và cho phép những gì.

## 1. Hai chế độ

| `CRM_MODE` | Bàn giao cho | Quản lý khách hàng |
|---|---|---|
| `single` | Người dùng cuối có một hoặc nhiều website | Tắt, ẩn hoàn toàn |
| `company` | Công ty có nhiều khách hàng, mỗi khách có một hoặc nhiều website | Bật |

Mỗi lần bàn giao là một bản cài riêng: database riêng, `ENCRYPTION_KEY` riêng.

**Không còn tầng đối tác của bản cũ** (root quản lý nhiều đối tác, mỗi đối tác một nhóm khách). Một đơn vị như vậy nay là một bản cài `company` riêng.

## 2. Chức năng theo chế độ

| Chức năng | `single` | `company` |
|---|---|---|
| Thống kê, Lịch, Bài viết, Website | Có | Có |
| Nhiều nhà cung cấp API và model | Có | Có |
| Widget gắn lên website để viết tại chỗ | Có | Có |
| [Tạo ảnh cho bài viết](06-tao-anh.md) | Khi đã cài API tạo ảnh | Khi đã cài API tạo ảnh; tắt được với từng khách hàng |
| Viết ngay, lên lịch, chọn tự gửi webhook | Có | Có |
| Khách hàng, gói, hạn mức, Credit | Không | Có |
| Tài khoản đăng nhập cho từng khách | Không | Có |
| Từ khóa | Không | Có |
| Giá model, chi phí AI, tỷ giá | Không | Có |
| Giao bài, Worker | Không có trên menu; phần cần thiết nằm trong Cài đặt nâng cao và chi tiết bài | Có |

**Chế độ `single`:** khi cài đặt, hệ thống tự tạo một khách hàng ẩn với gói "Không giới hạn". Mọi website thuộc khách này. Người dùng không thấy khái niệm khách hàng, gói hay hạn mức.

**Chế độ `company`:** khách nào được cấp tài khoản sẽ có màn hình gần như chế độ `single`, nhưng chỉ thấy website và bài của mình, và tự lưu được nhiều key AI riêng.

## 3. Vai trò

| Vai trò | `single` | `company` |
|---|---|---|
| `admin` | Chủ website | Nhân viên quản trị của công ty |
| `customer` | Không có | Khách hàng được công ty cấp tài khoản |

**Luồng `single`:** admin thêm nhà cung cấp API, model và website. Sau đó viết trong CRM, hoặc gắn widget lên website rồi viết ở đó.

**Luồng `company`:**

1. Admin công ty thêm nhà cung cấp API, model và giá.
2. Tạo khách hàng, cấp số bài hoặc Credit, tạo website cho khách, và cấp tài khoản nếu cần.
3. Admin viết giùm khách trong CRM. Bài trừ vào hạn mức của khách đó.
4. Khách đăng nhập tự viết bằng hạn mức được cấp, hoặc tự thêm nhà cung cấp API riêng để viết mà không trừ hạn mức.

## 4. Nhà cung cấp API

Chỉ dùng **một loại: API tương thích OpenAI**, thêm được **nhiều nhà cung cấp**. Mỗi nhà cung cấp cần ba thông tin: **tên, Base URL, key**. Admin và khách hàng dùng cùng một form.

- Bỏ phần gọi riêng cho OpenAI, Anthropic, xAI và đồng bộ giá xAI. Mã worker chỉ còn một đường gọi AI.
- Vẫn dùng được các hãng đó nếu họ có địa chỉ tương thích OpenAI. Phải thử từng model thật trước khi bàn giao, vì mức tương thích mỗi nơi khác nhau.
- Chế độ `company`: nhà cung cấp phải trả số token đã dùng thì mới tính được chi phí. Nếu không trả, bài dùng gói Credit sẽ vào "Chờ đối soát". Nút "Kiểm tra model" phải kiểm tra cả điều này.
- Model lấy từ `GET {base_url}/models`, người dùng chỉ tích chọn. Nhà cung cấp không hỗ trợ `/models` thì không dùng được.
- Base URL phải là `https://` công khai. CRM chặn địa chỉ nội bộ (localhost, 10.x, 192.168.x, 169.254.x...) và không theo chuyển hướng, để key không bị gửi nhầm chỗ và không ai dùng CRM dò mạng nội bộ. Máy chủ AI tự dựng trong mạng LAN: quản trị bật `AI_ALLOW_PRIVATE_NETWORK=true`. Key riêng của khách luôn bị chặn, không theo biến này.

**Giá model chỉ có ở chế độ `company`**, vì chỉ nơi này cấp số bài hoặc Credit cho khách.

- Chế độ `single`: không nhập giá, không tính chi phí, chọn model xong là viết được.
- `/models` chuẩn của OpenAI không có giá, nên giá nhập tay. Gói Credit bắt buộc model có giá. Gói theo số bài và gói Không giới hạn vẫn viết được khi chưa có giá, chỉ là báo cáo chi phí ghi "Chưa có giá".

- **Bài khách viết bằng key riêng không tính giá**, kể cả khi model trùng tên với model công ty đã nhập giá. Bài này không trừ hạn mức, không cộng vào báo cáo chi phí và không bị báo "Chưa có giá". Vẫn đếm vào số bài đã viết.

**Hai cách nhập giá**, đều tính trên 1 triệu token (M):

| Cách | Công thức |
|---|---|
| Giá In / Out riêng | (token In × giá In + token Out × giá Out) ÷ 1.000.000 |
| Một giá chung | (token In + token Out) × giá ÷ 1.000.000 |

- Model tạo ảnh dùng cách thứ ba: giá mỗi ảnh. Xem [06-tao-anh.md](06-tao-anh.md).
- Token đọc từ cache tính như token In. Token suy luận đã nằm trong token Out, không cộng lần nữa.
- Giá nhập bằng VND hoặc USD, lưu kèm tỷ giá lúc nhập.
- Mức Credit giữ trước cũng tính theo cách đã chọn. Với giá chung, cả In và Out đều dùng giá đó.

## 5. Quy tắc kỹ thuật

1. **Chặn ở máy chủ, không chỉ ẩn menu.** API của chức năng đang tắt trả 404.
2. **Đọc `CRM_MODE` lúc khởi động, không phải lúc build.** Đổi chế độ chỉ cần sửa env rồi khởi động lại.
3. **Thiếu hoặc sai giá trị thì không khởi động**, kèm thông báo rõ. Không tự đoán chế độ.
4. CRM và worker phải cùng chế độ. CRM ghi chế độ đang chạy vào `system_meta`; worker thấy khác thì dừng và báo lỗi.
5. API `/v1`, widget và webhook giống nhau ở cả hai chế độ.

## 6. Đổi chế độ sau khi bàn giao

| Đổi | Kết quả |
|---|---|
| `single` → `company` | Dữ liệu giữ nguyên. Khách hàng ẩn hiện ra thành khách đầu tiên, đổi tên và gói được. Phải nhập giá model trước khi cấp Credit; bài viết trước đó không có chi phí |
| `company` → `single` | Chỉ được khi có tối đa một khách hàng và khách đó không có tài khoản đăng nhập. Nếu không, hệ thống từ chối khởi động để không giấu dữ liệu |

Ở chế độ `single`, yêu cầu mới từ CRM, API và widget dùng gói không giới hạn của chủ website. Gói cũ của khách, thời hạn, số dư Credit và các giới hạn trong `company` được lưu lại để dùng khi chuyển về `company`. Việc chuyển chế độ không tự hoàn hay thu thêm các khoản đã ghi.

## 7. Tùy chọn gửi webhook

Mỗi bài có công tắc **"Tự gửi về website khi viết xong"**, lưu ở `jobs.auto_deliver`.

| | Bật | Tắt |
|---|---|---|
| **Viết ngay** | Viết xong gửi luôn | Giữ trong CRM |
| **Lên lịch** | Gửi khi viết xong, hoặc gửi đúng giờ hẹn | Viết theo lịch rồi giữ trong CRM |

- Mặc định: viết ngay thì tắt, lên lịch thì bật.
- Website chưa có webhook: công tắc bị khóa ở trạng thái tắt, kèm nút "Cấu hình webhook". Vẫn viết và lên lịch được.
- Đổi được công tắc cho tới khi bài viết xong.
- Bài giữ trong CRM luôn có nút "Gửi bài", kể cả bài lên lịch. Bản cũ chỉ cho gửi tay bài viết ngay và viết lại.
- Viết lại một bài lỗi thì giữ nguyên lựa chọn cũ. Cách này sửa lỗi "thử lại lịch bị lỗi nhưng không gửi bài".
- Bài viết lỗi không gửi webhook; website chỉ nhận bài đã viết xong.
- API `/v1` không đổi: `mode: scheduled` là bật, `mode: preview` là tắt.

## 8. Cài đặt khi bàn giao

```dotenv
CRM_MODE=single
DB_CONNECTION=mysql
DB_HOST=127.0.0.1
DB_PORT=3306
DB_DATABASE=crm
DB_USERNAME=crmcontent
DB_PASSWORD=
ENCRYPTION_KEY=...
PUBLIC_URL=https://crm.example.com
MEDIA_DIR=/var/lib/crm/media
# Chỉ bật khi máy chủ AI nằm trong mạng nội bộ của khách (http://, 192.168...).
AI_ALLOW_PRIVATE_NETWORK=false
# Chỉ bật khi thử với website chạy trên máy (webhook, danh mục liên kết ở http:// hoặc mạng nội bộ).
WEBHOOK_ALLOW_PRIVATE_NETWORK=false
```

1. Tạo database trống và `ENCRYPTION_KEY` mới. Giao khách cất giữ khóa; mất khóa là mất toàn bộ key AI đã lưu.
2. Chạy lệnh cài đặt: tạo bảng, tạo tài khoản quản trị, và tạo khách hàng ẩn nếu là `single`.
3. Khởi động CRM và worker.
4. Đăng nhập, cấu hình email gửi OTP, nhà cung cấp API, rồi website đầu tiên.

OTP cần email hoạt động, nên lần đăng nhập đầu tiên phải cho cấu hình SMTP trước khi bắt buộc OTP.
