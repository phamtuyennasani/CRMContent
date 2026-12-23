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

### Nâng cấp bản đang dùng

1. Sao lưu thư mục ảnh và khóa mã hóa (`ENCRYPTION_KEY`).
2. Cài phụ thuộc bằng `pnpm install --frozen-lockfile`, rồi build bằng `pnpm build`. Build lỗi thì dừng ở đây, database chưa bị thay đổi.
3. Dừng CRM và worker.
4. Chạy `pnpm crm migrate --backup-dir ../crm-backups`. Khi có migration cần chạy, lệnh sao lưu database vào thư mục này trước. Sao lưu lỗi thì migration không chạy.
5. Chạy `pnpm crm check`, rồi khởi động CRM và worker trên cùng phiên bản.

Lệnh sao lưu cần `mysqldump` của MySQL 8; bản của MariaDB không dùng được. Nếu máy có nhiều bản, đặt `MYSQLDUMP_PATH` trỏ tới đúng tệp. Đặt thư mục sao lưu ngoài thư mục mã nguồn, vì tệp chứa toàn bộ dữ liệu của CRM.

Nếu bản mới không chạy được, có thể mở lại bản liền trước trên database đã nâng cấp. CRM chỉ từ chối khởi động khi database thiếu migration.

Trên VPS, `scripts/vps/crmcontent-deploy.sh` tự làm các bước trên, trừ bước 1. Script không dừng CRM khi chạy migration, lưu bản sao lưu ở `shared/backups` và giữ 5 bản gần nhất. Sửa script này thì phải chép lại vào `/usr/local/bin/crmcontent-deploy` trên VPS; push mã nguồn không tự cập nhật nó.

Hai migration `0009_job_integrity` và `0010_provider_limits` cập nhật giới hạn ảnh, đánh dấu bài tự gửi đã mất nhật ký giao, lưu mã yêu cầu từ khóa và bổ sung số token dự trù. Bài đã mất nhật ký giao sẽ bị chặn gửi lại để tránh đăng trùng. Trước khi điều chỉnh thủ công khoản giữ cũ, đối chiếu `quota_reservations` với `ai_calls` và lịch sử website. Migration giữ nguyên số dư.

Migration `0011_password_reset` thêm mục đích `password_reset` vào `otp_challenges` để tách các yêu cầu đặt lại mật khẩu khỏi mã đăng nhập và đổi email.

Xem [truy vấn đối soát dữ liệu trước nâng cấp](docs/04-thiet-ke-mysql.md#đối-soát-dữ-liệu-trước-nâng-cấp) để tìm khoản giữ cần kiểm tra và lịch bị lệch kỳ.

Migration `0022_payments_notifications` thêm giá gói, lịch sử thanh toán, email thông báo và cảnh báo sự cố. Gói đã đăng ký từ trước chưa có giá nên không tính là khách còn nợ; đặt giá bằng nút **Thanh toán** ở trang khách hàng.

Migration `0023_edit_refresh` thêm lịch sử sửa bài, mã bài trên website lưu theo từng bài (điền sẵn từ các lượt giao đã xong) và sự kiện `article.updated`. Website muốn nhận bài đã sửa hoặc bài làm mới đè lên bài cũ cần lấy lại code nhận bài ở **Website → Hướng dẫn** và viết thêm hàm cập nhật bài. Website giữ code cũ vẫn nhận bài mới như trước; bản cập nhật gửi tới đó bị từ chối và không sinh bài trùng.

#### Khôi phục bản sao lưu

Dùng khi migration lỗi giữa chừng. Dừng CRM và worker trước. Dữ liệu phát sinh sau lúc sao lưu sẽ mất, nên giữ thêm một bản của database hiện tại nếu cần đối chiếu. Phải nạp vào database trống, vì bảng do migration mới tạo không có trong bản sao lưu.

```bash
mysql -h 127.0.0.1 -P 3306 -u crmcontent -p -e 'DROP DATABASE crm_dev; CREATE DATABASE crm_dev'
gunzip -c ../crm-backups/<tên tệp>.sql.gz | mysql -h 127.0.0.1 -P 3306 -u crmcontent -p crm_dev
```

Thay cổng, tài khoản và tên database theo `.env`. Sau đó mở lại phiên bản CRM đã chạy trước khi nâng cấp.

### Tự cập nhật khi sửa code

Chạy `pnpm dev:all` trong một terminal. Khi lưu file, Next.js cập nhật trang CRM, Node.js khởi động lại worker nếu mã nguồn mà worker sử dụng thay đổi và esbuild đóng gói lại widget. Tải lại trang nhúng widget để xem bản mới. Nhấn `Ctrl+C` để dừng cả ba.

Để chạy riêng từng phần, dùng `pnpm dev` cho CRM và `pnpm worker:dev` cho worker ở terminal khác. Lệnh `pnpm worker` vẫn chạy bình thường và không tự khởi động lại khi sửa code.

CRM và worker dùng chung `.env` ở thư mục gốc. Sau khi sửa file này, dừng và chạy lại các tiến trình để nạp cấu hình mới.

Khi chạy `pnpm dev` (`NODE_ENV=development`), bạn đăng nhập bằng tên tài khoản và mật khẩu, kể cả khi đã cấu hình SMTP. Bản production vẫn yêu cầu OTP trên thiết bị mới nếu tài khoản có email đã xác minh và CRM đã bật SMTP. Đổi email và đặt lại mật khẩu vẫn cần mã xác minh ở cả hai môi trường.

### Quên mật khẩu

Quản trị viên cấu hình **Cài đặt → Email / SMTP** và đặt `PUBLIC_URL` trỏ tới địa chỉ CRM mà người dùng có thể mở. Trên production, địa chỉ này phải dùng HTTPS. Mỗi tài khoản cần có địa chỉ email đã xác minh.

1. Tại trang đăng nhập, chọn **Quên mật khẩu?**, nhập tên đăng nhập rồi bấm **Gửi mã và liên kết**.
2. Mở liên kết trong email mới nhất, nhập mã OTP 8 chữ số trong cùng thư và nhập mật khẩu mới hai lần. Mật khẩu dài 12–256 ký tự và phải khác mật khẩu hiện tại.
3. Đăng nhập lại. Mọi phiên và thiết bị tin cậy cũ của tài khoản đã được thu hồi.

Mã và liên kết có chung thời hạn 10 phút tính từ khi cấp. Mở hoặc tải lại trang không tiêu thụ liên kết. Sau khi đổi mật khẩu thành công, nhập sai mã 5 lần hoặc nhận mã thay thế, liên kết cũ không còn dùng được. Có thể yêu cầu gửi lại sau 60 giây. Nếu chưa có email đã xác minh hoặc mất quyền truy cập hộp thư, hãy liên hệ quản trị viên.

### Theo dõi hệ thống

Bản production gửi email cho quản trị khi worker dừng, trang CRM không mở được hoặc nhà cung cấp AI lỗi liên tục. Cần cấu hình **Cài đặt → Email / SMTP**, rồi mở **Cài đặt → Thông báo** và bấm **Gửi thử**.

CRM và worker kiểm tra lẫn nhau, nên cả máy chủ hoặc database ngừng chạy thì không bên nào gửi được. Để biết cả trường hợp này, cho một dịch vụ theo dõi bên ngoài mở `https://<tên miền>/healthz`: mã 200 là CRM và worker đều chạy, mã 503 là có phần đã dừng. Chi tiết ở [chế độ bàn giao](docs/05-che-do-ban-giao.md#6-cảnh-báo-hệ-thống).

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

## Tạo nhiều bài, sửa bài và làm mới bài cũ

- **Tạo nhiều bài:** ở form **Viết bài**, chọn **Nhiều bài** rồi dán danh sách từ khóa, mỗi dòng một từ khóa (tối đa 50 mỗi lần). Chọn **Lên lịch** để rải lịch: giờ của bài đầu tiên, số bài mỗi ngày và khoảng cách giữa các bài. Cả lô được tạo cùng lúc hoặc không bài nào được tạo.
- **Sửa bài:** mở bài đã viết xong, chọn **Sửa bài** để sửa tiêu đề, tóm tắt, nội dung và các trường SEO. Lưu không gọi AI và không trừ hạn mức. Mỗi lần lưu giữ lại bản trước đó, khôi phục được trong **Các bản trước**.
- **Gửi bản cập nhật:** bài đã có trên website mà sửa trong CRM thì chọn **Gửi bản cập nhật** để ghi đè bài cũ trên website.
- **Làm mới:** mở bài đã viết xong, chọn **Làm mới** để AI cập nhật bài. Bản làm mới giữ đường dẫn cũ và khi gửi sẽ ghi đè bài đã có trên website.

Hai việc ghi đè cần website dùng code nhận bài có xử lý `article.updated`. Xem [hợp đồng webhook](docs/02-api-va-hop-dong-tuong-thich.md#a6-webhook-gửi-về-website).

## Duyệt bài theo SEO, AEO và GEO

Vào **Bài viết**, mở một bài rồi chọn **Biên tập** để xem điểm SEO, đoạn trả lời từng câu hỏi và căn cứ của các dữ kiện. Nếu có cảnh báo nghiêm trọng, CRM giữ bài để duyệt và dừng tự gửi. Sau khi kiểm tra nguồn, chọn **Gửi bài** nếu muốn chuyển bài cho website ngay. Xem [cách đọc báo cáo và xử lý bài bị giữ](docs/07-seo-aeo-geo.md).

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
pnpm test:db         # gồm kiểm thử MySQL và truy vấn CRM
pnpm typecheck
pnpm db:types        # sinh lại packages/db/src/schema.ts sau khi thêm migration
```

Để chạy cả kiểm thử widget, cài Google Chrome và đặt `CRM_BROWSER_TESTS=1` khi chạy `pnpm test:db`. Trong PowerShell, dùng `$env:CRM_BROWSER_TESTS = '1'` trước lệnh test. Ca này mở Chrome không giao diện, dùng AI và website giả lập cục bộ, kiểm tra điền form, hạn mức và giao bài. Workflow triển khai chạy bộ test này trên MySQL 8.4 tạm. Nếu chạy riêng `pnpm test` khi thiếu `TEST_DATABASE_URL`, Vitest bỏ qua các ca cần MySQL.
