# CRMContent

CRM viết bài bằng AI, viết lại từ `node_service` bằng Next.js + MySQL.
Tài liệu phân tích và thiết kế nằm trong [`docs/`](docs/).

## Cấu trúc

- `apps/crm` — giao diện CRM (Next.js 16)
- `apps/worker` — worker chạy nền
- `packages/core` — cấu hình, mã hóa, đăng nhập, chế độ chạy
- `packages/db` — kết nối MySQL, migration, kiểu dữ liệu sinh từ schema

## Chạy trên máy

Cần Node 26, pnpm 11 và MySQL 8.4 (`mysqld` có trong PATH nếu dùng sandbox).

```bash
pnpm install
pnpm sandbox start   # MySQL riêng ở 127.0.0.1:3407, dữ liệu trong .sandbox/
pnpm sandbox env     # tạo .env (không ghi đè nếu đã có)
pnpm crm setup       # tạo bảng, ghi chế độ, tạo tài khoản quản trị
pnpm dev             # CRM ở http://localhost:3000
pnpm worker          # worker
```

Dùng MySQL có sẵn: chép `.env.example` thành `.env`, điền `DATABASE_URL`, `ENCRYPTION_KEY`, rồi chạy `pnpm crm setup`.

Máy chủ email hỏng nên không ai nhận được mã đăng nhập: chạy `pnpm crm smtp-off` để tắt SMTP, đăng nhập bằng mật khẩu, rồi lưu lại SMTP ở Cài đặt → Email / SMTP.

## Kiểm tra

```bash
pnpm test:db         # toàn bộ test, kể cả test cần MySQL (chạy trên sandbox)
pnpm typecheck
pnpm db:types        # sinh lại packages/db/src/schema.ts sau khi thêm migration
```
