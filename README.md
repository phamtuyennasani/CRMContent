# CRMContent

CRM viết bài bằng AI, viết lại từ `node_service` bằng Next.js + MySQL.
Tài liệu phân tích và thiết kế nằm trong [`docs/`](docs/).

## Cấu trúc

- `apps/crm` — giao diện CRM (Next.js 16)
- `apps/worker` — worker chạy nền
- `packages/core` — cấu hình, mã hóa, đăng nhập, chế độ chạy
- `packages/db` — kết nối MySQL, migration, kiểu dữ liệu sinh từ schema

## Chạy trên máy

Cần Node 24 trở lên, pnpm 11 và MySQL. Có thể dùng MySQL 8.4 hoặc MySQL 9.6 trên FlyEnv.

### Dùng MySQL của FlyEnv

1. Bật MySQL trong FlyEnv và kiểm tra cổng đang dùng. Cấu hình mẫu dùng `127.0.0.1:3306`.
2. Nếu cài mới, tạo database `crm_dev` và cấp quyền cho tài khoản `crmcontent` trên riêng database này.
3. Nếu chưa có `.env`, chép từ `.env.example`, điền `CRM_MODE`, `ENCRYPTION_KEY` và thông tin MySQL bên dưới. Khi chuyển máy chủ, giữ nguyên khóa mã hóa của dữ liệu cũ.

```dotenv
DB_CONNECTION=mysql
DB_HOST=127.0.0.1
DB_PORT=3306
DB_DATABASE=crm_dev
DB_USERNAME=crmcontent
DB_PASSWORD=
```

Điền mật khẩu MySQL vào `DB_PASSWORD`. Nếu có dấu `#` hoặc khoảng trắng, đặt trong dấu nháy, ví dụ `DB_PASSWORD='abc# 123'`. CRM tự mã hóa các ký tự đặc biệt khi ghép địa chỉ kết nối. Với MySQL trên máy này, CRM tự thêm `allowPublicKeyRetrieval=true`.

Nếu có `DATABASE_URL` khác rỗng, CRM ưu tiên URL đó để tương thích với bản cũ và cấu hình riêng như TLS. Xóa hoặc để trống biến này khi chuyển sang `DB_*`.

```bash
pnpm install
pnpm crm setup       # tạo bảng, ghi chế độ, tạo tài khoản quản trị
pnpm crm check       # kiểm tra cấu hình, migration và khóa mã hóa
pnpm dev:all         # CRM ở http://127.0.0.1:3000, worker và widget
```

### Tự cập nhật khi sửa code

Chạy `pnpm dev:all` trong một terminal. Khi lưu file, Next.js cập nhật trang CRM, Node.js khởi động lại worker nếu mã nguồn mà worker sử dụng thay đổi và esbuild đóng gói lại widget. Tải lại trang nhúng widget để xem bản mới. Nhấn `Ctrl+C` để dừng cả ba.

Để chạy riêng từng phần, dùng `pnpm dev` cho CRM và `pnpm worker:dev` cho worker ở terminal khác. Lệnh `pnpm worker` vẫn chạy bình thường và không tự khởi động lại khi sửa code.

CRM và worker dùng chung `.env` ở thư mục gốc. Sau khi sửa file này, dừng và chạy lại các tiến trình để nạp cấu hình mới.

Khi chạy `pnpm dev` (`NODE_ENV=development`), bạn đăng nhập bằng tên tài khoản và mật khẩu, kể cả khi đã cấu hình SMTP. Bản production vẫn yêu cầu OTP trên thiết bị mới nếu tài khoản có email đã xác minh và CRM đã bật SMTP. Đổi email vẫn cần mã xác minh ở cả hai môi trường.

### Dùng sandbox

Nếu muốn chạy MySQL riêng ở `127.0.0.1:3407`, thêm `mysqld` vào PATH và chạy `pnpm sandbox start`, `pnpm sandbox env` trước bước `pnpm crm setup`. Lệnh tạo cấu hình giữ nguyên `.env` nếu đã có.

Máy chủ email hỏng nên không ai nhận được mã đăng nhập: chạy `pnpm crm smtp-off` để tắt SMTP, đăng nhập bằng mật khẩu, rồi lưu lại SMTP ở Cài đặt → Email / SMTP.

## Ảnh bài viết

CRM và worker cần dùng chung thư mục `MEDIA_DIR` và cùng database. Worker ghi file WebP, CRM phục vụ ảnh công khai ở `{PUBLIC_URL}/media/<tên-ảnh>.webp`. [Tên ảnh](docs/06-tao-anh.md#6-lưu-và-gửi-ảnh) mô tả nội dung bài hoặc cảnh minh họa. Liên kết UUID cũ vẫn hoạt động. Nếu chạy trên hai máy, hãy gắn cùng ổ lưu trữ. Khi chuyển máy cần sao chép cả thư mục ảnh. Chỉ khôi phục MySQL sẽ thiếu file gốc.

## Phân tích từ khóa

Đăng nhập bằng quản trị viên ở chế độ `company`, tạo khách hàng và website rồi mở **Từ khóa**. Giữ `pnpm worker` chạy để xử lý hàng đợi. Có thể đóng trang rồi mở lại lượt phân tích trong lịch sử.

- Nguồn mặc định là [Keyword Tool miễn phí](https://keywordtool.io/mcp/guest). Worker gửi chủ đề, thị trường, ngôn ngữ và dạng gợi ý. Ô “Chưa có” nghĩa là nguồn không cung cấp số liệu. Để dùng [API Pro](https://keywordtool.io/api), nhập API key ở **Cài đặt → Từ khóa**.
- Phân nhóm AI là tùy chọn có tính phí. Bật model viết bài và khai báo giá có hiệu lực ở **Bảng giá**. Khi bật phân nhóm, worker gửi tối đa 50 gợi ý cùng thông tin sản phẩm và khách hàng mục tiêu cho model đã chọn. Nếu AI lỗi hoặc vượt trần phí dự tính, gợi ý từ nguồn vẫn được lưu.
- Hạn mức theo khách hàng tính theo giờ Việt Nam. Lượt không có gợi ý được hoàn lại. Cùng yêu cầu trên cùng website sẽ dùng lại kết quả đã hoàn tất trong thời hạn đặt ở **Cài đặt → Từ khóa**.
- Chọn **Viết bài** từ bảng hoặc **Dùng để viết bài** từ chủ đề AI để điền sẵn website, từ khóa và ngôn ngữ. Có thể bỏ liên kết trước khi gửi bài.

## Kiểm tra

Để dùng cùng máy chủ FlyEnv cho test và sinh kiểu, thêm các biến sau vào `.env`. Dùng tài khoản riêng có quyền tạo, sửa và xóa đúng hai database này.

```dotenv
DB_TEST_DATABASE=crmcontent_test
DB_TYPES_DATABASE=crmcontent_types
DB_TOOLS_USERNAME=crmcontent_tools
DB_TOOLS_PASSWORD=
```

Các công cụ dùng chung `DB_HOST` và `DB_PORT` với CRM. Các biến cũ `TEST_DATABASE_URL` và `DB_TYPES_URL` vẫn được ưu tiên cho từng lệnh nếu có. Khi cả URL và tên database của một lệnh đều trống, lệnh đó dùng sandbox.

- **`test:db` xóa và tạo lại database có đuôi `_test`.** Chỉ dùng database dành riêng cho test.
- `db:types` tạo database có đuôi `_types`, chạy migration rồi xóa database vừa tạo. Nếu database đã tồn tại, lệnh sẽ dừng.

```bash
pnpm test:db         # toàn bộ test, kể cả test cần MySQL
pnpm typecheck
pnpm db:types        # sinh lại packages/db/src/schema.ts sau khi thêm migration
```
