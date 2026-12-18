# Phân tích hệ thống cũ (node_service)

Ngày 15/12/2026. Tài liệu này là nền để viết lại dự án từ giao diện đến mã nguồn.

- Nguồn: mã trong `/Users/phamtuyen/Sites/localhost/node_service`, gồm cả các thay đổi chưa commit. Mọi đường dẫn file bên dưới tính từ thư mục đó.
- Cách làm: chỉ đọc mã. Chưa chạy ứng dụng, chưa kết nối database, chưa xem giao diện trên trình duyệt.
- Danh mục API và các quy ước mà website khách đang phụ thuộc nằm ở [02-api-va-hop-dong-tuong-thich.md](02-api-va-hop-dong-tuong-thich.md).

## 1. Hệ thống này làm gì

NodeService là dịch vụ viết bài bằng AI cho nhiều website. Một bài đi qua các bước sau:

1. Người dùng nhập từ khóa, giọng văn, phong cách, độ dài. Nơi nhập có thể là CRM, widget trong trang quản trị của website khách, hoặc API.
2. Hệ thống giữ trước hạn mức của khách (theo số bài hoặc theo Credit).
3. Worker tìm tư liệu trên web, lập dàn ý, viết bài, chấm SEO và tự sửa lỗi hình thức.
4. Bài được lưu trong CRM, điền vào form qua widget, hoặc gửi về website qua webhook đúng giờ hẹn.
5. Hệ thống chốt chi phí AI và trừ hạn mức.

Sản phẩm có năm khối:

| Khối | Vai trò | Công nghệ hiện tại | Dòng mã |
|---|---|---|---|
| CRM | Trang quản trị cho root, đối tác, khách cá nhân | React 19, Ant Design 6, Recharts, Vite | 7.100 |
| API | 107 endpoint cho CRM, website khách và widget | Fastify 5, MongoDB | 7.700 |
| Worker | Viết bài, gửi webhook, phân tích từ khóa, dọn dữ liệu | Node.js, hàng đợi tự viết trên MongoDB | 4.200 |
| Widget | Nút "Viết bài AI" nhúng vào form của website khách | TypeScript thuần, Shadow DOM | 1.800 |
| Bộ tích hợp | Kit Laravel, package Composer, package PHP thuần | PHP | 3.500 (kể cả tài liệu) |

Bộ kiểm thử có khoảng 22.500 dòng. Đây là tài sản đáng giữ khi viết lại.

## 2. Người dùng và phạm vi

| Vai trò | Thấy gì |
|---|---|
| **Root** | Toàn bộ. Chuyển được giữa các nhóm đối tác |
| **Đối tác** (`provider`) | CRM đầy đủ của riêng nhóm mình: khách, website, bài, key AI, SMTP, cài đặt |
| **Khách cá nhân** (`customer`) | Bài viết, website, key AI và tài khoản của mình |
| **Website khách** | Gọi API `/v1` bằng token và chữ ký |
| **Biên tập viên** | Dùng widget trên website khách, không cần tài khoản CRM |

- Mỗi đối tác có một database MongoDB riêng, tên `crm_p_<hash>`.
- Giao diện đối tác đang bị ẩn mặc định bằng cờ build `CRM_SHOW_PARTNERS`, nhưng API và worker của đối tác vẫn chạy.

## 3. Chức năng theo màn hình

### 3.1 CRM của root và đối tác

| Nhóm menu | Màn hình | Chức năng chính |
|---|---|---|
| Vận hành | **Tổng quan** | Việc cần xử lý, hàng đợi và worker, số bài theo kỳ, biểu đồ sản lượng và chi phí, lịch sắp tới, lỗi gần đây |
| | **Lịch bài viết** (mở từ Tổng quan) | Số bài lên lịch, đã viết, đã giao theo tháng và theo giờ |
| | **Yêu cầu viết** | Danh sách, lọc, viết ngay, lên lịch, viết lại, gửi bài, xuất PDF, xóa nhiều |
| | **Nhóm bài viết** (mở từ Yêu cầu viết) | Bài gốc và các bản dịch theo từng ngôn ngữ |
| | **Phân tích từ khóa** | Lấy gợi ý từ khóa, cho AI nhóm chủ đề, chuyển thẳng sang viết bài |
| | **Giao bài** | Các lượt gửi webhook, lịch sử từng lần thử, gửi lại |
| Khách hàng & website | **Khách hàng** | Hồ sơ, gói, hạn mức, tài khoản đăng nhập, lịch sử hạn mức, đối soát Credit |
| | **Website** | Token, khóa ký, khóa webhook, danh mục liên kết nội bộ, hướng dẫn tích hợp, tải ZIP |
| Cấu hình AI | **Nhà cung cấp AI** | OpenAI, Anthropic, xAI và nhiều kết nối OpenAI Compatible; bật/tắt model; kiểm tra kết nối |
| | **Bảng giá model** | Giá theo phiên bản và ngày hiệu lực, đồng bộ giá xAI |
| Hệ thống | **Cài đặt** | 5 tab: Vận hành, Giới hạn AI, Lưu trữ dữ liệu, Email/SMTP, Từ khóa |
| | **Đối tác** (chỉ root) | Tạo, đổi tên, khóa, đặt lại mật khẩu, chuyển sang quản lý nhóm |
| | **Tài khoản** | Tên, email nhận OTP, mật khẩu, thiết bị tin cậy |

Chi tiết một bài hiện là ngăn kéo có 9–10 tab: Yêu cầu, Dàn ý, Nguồn nghiên cứu, Bản gốc để dịch, Bài viết, Liên kết nội bộ, Kiểm tra SEO, JSON, Lần gọi AI, Giao bài.

### 3.2 CRM của khách cá nhân

| Màn hình | Chức năng chính |
|---|---|
| **Bài viết & lịch đăng** | Số dư hạn mức, danh sách bài, viết ngay, lên lịch đăng, hủy lịch, gửi bài, sao chép HTML |
| **Website** | Như màn Website của root, thêm quyền cho widget dùng key đã lưu trong CRM |
| **API key riêng** | Base URL, API key, model mặc định |
| **Tài khoản** | Như trên |

Khách cá nhân chưa có tìm kiếm, lọc trạng thái, viết lại, xuất PDF, xem dàn ý hay điểm SEO.

### 3.3 Đăng nhập

1. Nhập tên đăng nhập và mật khẩu.
2. Nhập OTP 8 số gửi qua email, trừ khi thiết bị đã được tin cậy trong 30 ngày.
3. Trình duyệt tự tạo một khóa riêng và ký mọi yêu cầu gửi lên. Người dùng không thấy bước này.
4. Lưu Cài đặt phải nhập lại mật khẩu.

Chưa có chức năng "Quên mật khẩu". Root được tạo bằng dòng lệnh.

### 3.4 Widget

Widget có ba màn:

1. **Form:** model, từ khóa, giọng văn, phong cách, độ dài, hướng dẫn thêm, chọn nguồn thanh toán.
2. **Tiến trình:** bước đang chạy và thời gian chờ.
3. **Xem trước:** bài viết, thông tin SEO, nút dịch sang ngôn ngữ khác, nút Áp dụng vào form.

Widget không có viết lại và không có đặt lịch. Hai việc này chỉ làm được qua CRM hoặc API.

## 4. Quy trình viết một bài

| Bước | Việc làm | Gọi AI |
|---|---|---|
| 1. Nhận việc | Worker giành bài, giữ khóa tạm thời để không chạy trùng | 0 |
| 2. `research` | Tìm DuckDuckGo hoặc Tavily, tối đa 10 nguồn. Lỗi thì bỏ qua | 0 |
| 3. `outline` | Lập dàn ý | 1 |
| 4. Liên kết nội bộ | Chọn tối đa 12 trang ứng viên từ danh mục đã đọc; AI chèn khoảng 1 liên kết mỗi 300 từ (2–6) | 0 |
| 5. `draft` | Viết bài, làm sạch HTML, lưu bản nháp | 1 |
| 6. `seo_check`, `seo_repair` | Chấm 7 tiêu chí, sửa tối đa 2 lượt | 0–2 |
| 7. Hoàn tất | Lưu bài, trừ hạn mức, tạo lượt giao trong cùng một giao dịch | 0 |

- Một bài gọi AI tối đa 8 lần với cấu hình mặc định (3 lần thử).
- Bản dịch là một yêu cầu riêng, chỉ gọi AI một lần và bỏ qua bước nghiên cứu, dàn ý, sửa SEO.
- Trạng thái bài lưu trong database: `scheduled`, `queued`, `writing`, `ready`, `failed`, `canceled`.
- Hệ thống cũ không tạo ảnh và không cho phép thẻ `img` trong bài. Bản mới có tạo ảnh, xem [06-tao-anh.md](06-tao-anh.md).

**Thời gian chạy:** không có trần tổng cho một lượt gọi AI. Ước tính xấu nhất cho bài 2.500 từ là khoảng 17 phút, với giả định AI sinh 50 token/giây. Vì vậy worker phải là tiến trình chạy liên tục, không đặt được trong hàm serverless giới hạn 300 giây.

## 5. Quy tắc nghiệp vụ phải giữ

**Hạn mức**
- Có ba loại gói: chỉ dùng key riêng, theo số bài, theo Credit.
- Giữ hạn mức ngay khi tạo yêu cầu, trong cùng giao dịch. Thành công thì trừ, lỗi hoặc hủy thì hoàn.
- Ngày và tháng tính theo giờ Việt Nam và theo **giờ hẹn**, không theo giờ bấm nút.
- Xóa bài đã viết xong không hoàn lại hạn mức.

**Credit**
- Giữ trước mức trần cho dàn ý, bài viết và 2 lượt sửa. Xong thì trừ theo chi phí thật và hoàn phần dư.
- Job lỗi vẫn bị tính phần AI đã tiêu. Không bao giờ tự trừ vượt mức đã giữ.

**Viết và giao**
- Độ dài 600–2.500 từ. Tối đa 100 yêu cầu đang chờ cho mỗi khách.
- Chỉ bài có lịch mới tự gửi về website. Bài viết ngay và viết lại phải bấm **Gửi bài**.
- Website phải trả `{"success": true, "id_post": ...}` thì mới coi là đã giao. Gửi tối đa 4 lần, mặc định cách nhau 5 phút.

**Hai kiểu hẹn giờ khác nhau**
- Admin và API: đến giờ hẹn mới **bắt đầu viết**.
- Khách cá nhân: viết sớm trước 15 phút rồi **giao đúng giờ hẹn**.

**Bảo mật**
- Key AI, mật khẩu SMTP, khóa webhook được mã hóa bằng `ENCRYPTION_KEY`. Key của khách bị xóa khỏi bài khi viết xong.
- Nội dung HTML luôn được lọc. Gọi ra URL của khách phải chặn địa chỉ mạng nội bộ.

## 6. Dữ liệu

Mục này mô tả bản cũ. Bản mới dùng MySQL, xem [04-thiet-ke-mysql.md](04-thiet-ke-mysql.md).

MongoDB, cần replica set vì dùng transaction và change stream. Các nhóm collection chính:

| Nhóm | Collection |
|---|---|
| Khách và website | `customers`, `sites`, `site_content` |
| Bài viết | `jobs`, `ai_attempts` |
| Hạn mức và giá | `quota_reservations`, `model_prices` |
| Giao bài | `webhook_deliveries`, `webhook_attempts` |
| Cấu hình AI | `ai_providers`, `ai_models`, `provider_limits` |
| Từ khóa | `keyword_analyses`, `keyword_attempts`, `keyword_quota_reservations`, `keyword_settings`, `keyword_source_limits` |
| Tài khoản (chỉ ở database gốc) | `users`, `sessions`, `crm_trusted_devices`, `crm_login_challenges`, `crm_email_challenges`, `partners`, `partner_sites` |
| Vận hành | `runtime_settings`, `crm_mail_settings`, `runtime_maintenance`, `worker_heartbeats` và các collection chống dùng lại yêu cầu |

Thư mục `migrations/*.sql` là mã Postgres cũ, không còn dùng.

## 7. Lỗi và điểm yếu của bản cũ

Bản mới không nên mang các lỗi này theo. Những mục có dấu ✔ đã được kiểm tra lại trực tiếp trong mã khi tổng hợp tài liệu. Các mục còn lại ghi nhận từ lượt đọc mã chi tiết.

### 7.1 Sai chức năng

| Lỗi | Hậu quả | Vị trí |
|---|---|---|
| ✔ Lỗi mạng hoặc timeout khi gọi AI làm Credit treo ở "Chờ đối soát", kể cả khi bài đã viết xong | Khách bị giữ Credit tới khi admin chốt tay | `src/credit-settlement.ts:35` |
| ✔ Thử lại một lịch bị lỗi không tự gửi bài về website | Bài viết xong nhưng không được đăng, phải gửi tay | `src/api/crm-reports.ts:393`, `src/worker/writer.ts:156` |
| ✔ Trình duyệt lọc lại danh sách theo quy tắc khác server | Tìm theo mã yêu cầu của website ra bảng trống; lọc theo ngày làm mất bài | `web/src/Jobs.tsx:53-63`, `src/api/crm-reports.ts:631-649` |
| ✔ Form viết bài của admin không gửi mã chống trùng | Mất mạng rồi bấm lại có thể tạo hai bài | `web/src/Jobs.tsx:212` |
| ✔ "API dùng gần nhất" không cập nhật cho website chỉ gọi API | Nhìn vào tưởng website chưa kết nối | `src/api/public.ts:89`, `src/api/crm-customers.ts:200` |
| ✔ Dàn ý hỏng thì dùng dàn ý mẫu tiếng Việt, dù bài viết bằng tiếng khác | Bài tiếng Anh nhận đề mục tiếng Việt | `src/worker/provider.ts:105` |
| Viết lỗi ở bước bài viết thì thử lại từ đầu | Trả tiền lại cho phần dàn ý | `src/worker/writer.ts:532` |
| Giới hạn đầu ra của bản dịch tính theo độ dài yêu cầu, không theo bài gốc | Bài dài bị cắt khi dịch | `src/worker/provider.ts:442` |
| Mạng lỗi một lần là màn từ khóa ngừng cập nhật | Form bị khóa tới khi bấm tải lại | `web/src/Keywords.tsx:36` |
| ✔ Bấm ra ngoài là đóng cửa sổ chứa token vừa cấp | Mất token, phải cấp lại | `web/src/Websites.tsx:299` |
| Widget không có nút hủy và không có giới hạn thời gian chờ | Worker dừng thì biên tập viên kẹt, phải tải lại trang | `widget/ai-writer.ts:926` |

### 7.2 Hiệu năng và vận hành

| Vấn đề | Hậu quả | Vị trí |
|---|---|---|
| ✔ Danh sách bài tải **toàn bộ bài kèm nội dung** rồi mới lọc trong bộ nhớ | Càng nhiều bài càng chậm, và mặc định không tự dọn | `src/api/crm-reports.ts:63` |
| Tổng quan và nhóm bài cũng quét toàn bộ bài mỗi lần mở | Như trên | `src/api/crm-reports.ts:409`, `src/api/article-groups.ts:10` |
| ✔ Khởi động phải kiểm tra lần lượt từng database đối tác | Một database đối tác hỏng thì cả hệ thống không chạy | `src/partner-runtime.ts:15` |
| ✔ `npm run build` gọi lệnh `python` | Máy này chỉ có `python3`, build dừng ngay bước đầu | `package.json` |
| Kiểm tra sức khỏe worker chỉ ping database | Worker treo vẫn báo khỏe | `src/worker/health-server.ts` |

### 7.3 Bảo mật

| Vấn đề | Vị trí |
|---|---|
| ✔ Tài khoản thiếu trường `role` được coi là root | `src/workspaces.ts:48` |
| ✔ Chỉ lưu Cài đặt mới hỏi lại mật khẩu; đổi key AI, cấp token, đặt lại mật khẩu đối tác thì không | `src/api/crm-session.ts:66` |
| Biết tên đăng nhập là có thể khóa đăng nhập của người đó trong 5 phút | `src/api/crm-session.ts:277` |
| Kit Laravel mặc định chỉ kiểm tra "đã đăng nhập", nên website dùng chung đăng nhập cho thành viên thường có thể lộ key AI | `integrations/laravel-upload` |

### 7.4 Giao diện và cấu trúc mã

- Bộ lọc không nằm trên URL (trừ Tổng quan). Tải lại trang là mất bộ lọc và ngăn kéo đang mở.
- Tổng quan có khoảng 10 khối; lỗi giao bài xuất hiện ở 4 nơi.
- "Tín dụng" và "Credit" là hai đơn vị khác nhau nhưng tên gần như nhau. "Chờ giao" có chỗ ghi "Chờ xử lý".
- Chữ 9–11px được dùng 67 lần; nhiều chỗ độ tương phản thấp. Trên điện thoại, danh sách bài ẩn mất model, giờ và website. Chưa có chế độ tối.
- `Jobs.tsx` dài 833 dòng và chứa 4 màn hình. Form viết bài bị viết hai lần cho admin và khách cá nhân.
- Có 173 mã màu khác nhau trong CSS.
- Truy vấn database không có kiểu dữ liệu (`collection()` trả về `any`).

### 7.5 Nghi ngờ, cần kiểm tra trên dữ liệu thật

- **Dàn ý qua OpenAI có thể luôn lỗi 400.** Schema gửi ở chế độ `strict` nhưng có trường không bắt buộc, trái quy định của OpenAI. Cách kiểm tra: xem `ai_attempts` có `stage: outline` và mã `AI_REQUEST` hay không.
- **Trên Vercel mọi khách có thể dùng chung một hạn mức truy cập**, vì IP thật chưa được cấu hình qua `TRUSTED_PROXIES`.

## 8. Đề xuất cho bản mới

### 8.1 Chọn Next.js

| Tiêu chí | Next.js | Nuxt |
|---|---|---|
| Dùng lại mã giao diện và kiểu dữ liệu hiện có | Được, cùng React | Phải viết lại hết sang Vue |
| Logic chấm SEO, lọc HTML, tính giá, prompt | Dùng lại được (TypeScript thuần) | Dùng lại được |
| API và trang quản trị | Đủ | Đủ |
| Worker chạy dài | Cần tiến trình riêng | Cần tiến trình riêng |

Cả hai đều làm được. Next.js ít rủi ro hơn vì giao diện cũ đã là React. Chỉ nên chọn Nuxt nếu người bảo trì sau này quen Vue hơn.

### 8.2 Cấu trúc dự án

```text
CRMContent/
  apps/
    crm/        Next.js: giao diện CRM, API cho CRM, API /v1 cho website khách
    worker/     Node.js chạy liên tục: viết bài, webhook, từ khóa, dọn dữ liệu
  packages/
    core/       Nghiệp vụ: bài viết, hạn mức, Credit, giá, quyền
    db/         Kết nối MySQL, kiểu dữ liệu, truy vấn
    seo/        Chấm SEO, dùng chung cho worker và widget
    widget/     Widget, build thành một file độc lập
    php/        Bộ tích hợp Laravel và PHP
```

- **Chuyển sang MySQL** theo [04-thiet-ke-mysql.md](04-thiet-ke-mysql.md). Dữ liệu cũ cần một lần chuyển đổi; website khách không phải cài lại.
- **Widget là gói riêng**, vì nó chạy trên trang của khách và cần một file cố định, không phụ thuộc Next.js.
- **Mang theo gần như nguyên văn:** chấm SEO, lọc HTML, liên kết nội bộ, tính Credit và giá, prompt, ký webhook, cùng các bài test của chúng.
- **Viết lại:** giao diện, truy vấn danh sách, hàng đợi, phần gọi AI.

### 8.3 Menu mới

**Quản trị (chế độ Công ty)**

| Nhóm | Màn hình |
|---|---|
| Tổng quan | Tổng quan (việc cần xử lý, chỉ số, biểu đồ), Lịch |
| Nội dung | Bài viết (gộp Yêu cầu viết và Nhóm bài), Giao bài, Từ khóa |
| Khách hàng | Khách hàng, Website |
| AI | Nhà cung cấp API, Bảng giá |
| Hệ thống | Worker, Cài đặt |

**Khách cá nhân:** Bài viết, Lịch, Website, Gói & API key.

**Chế độ Chủ website:** Thống kê, Bài viết, Lịch, Website, Nhà cung cấp API, Cài đặt.

Tài khoản chuyển vào menu ở ảnh đại diện.

### 8.4 Thay đổi giao diện quan trọng nhất

1. **Chi tiết bài là một trang riêng** có URL, còn 4 tab: Bài viết, Biên tập (dàn ý, nguồn, SEO, liên kết), Giao bài, Kỹ thuật.
2. **Chi tiết website là một trang** có danh sách việc cần làm: token, khóa ký, webhook, danh mục liên kết.
3. **Một form viết bài cho mọi vai trò**: chọn "Viết ngay" hoặc "Lên lịch", và bật hoặc tắt "Tự gửi về website khi viết xong".
4. **Bộ lọc nằm trên URL** ở mọi danh sách. Nút xóa nhiều chỉ hiện khi đã chọn dòng.
5. **Gọi tên thống nhất:** "Số bài" và "Credit", bỏ "Tín dụng". Một bộ nhãn trạng thái cho toàn hệ thống.
6. **Chỉ làm giao diện máy tính.** Bản mới không làm giao diện điện thoại; bảng cuộn ngang khi cửa sổ hẹp, không ẩn cột.

### 8.5 Thứ tự làm

Bản cũ tiếp tục phục vụ khách cho tới bước 6.

1. **Thiết kế giao diện:** màu, chữ, thành phần chung, rồi các màn Bài viết, Chi tiết bài, Tổng quan, Website.
2. **Nền tảng:** dự án Next.js, kết nối MySQL có kiểu dữ liệu, đăng nhập, phân quyền.
3. **Màn hình CRM:** Bài viết → Khách hàng, Website → AI, Bảng giá (chế độ Công ty) → Cài đặt → Từ khóa.
4. **Worker:** chuyển quy trình viết bài, lưu kết quả từng bước để thử lại không trả tiền hai lần.
5. **API `/v1`, webhook và widget:** kiểm tra bằng chính các gói PHP đang phát hành.
6. **Chuyển đổi:** chuyển thử dữ liệu sang MySQL và đối chiếu, sau đó chuyển tên miền sang bản mới.

Phải dừng worker cũ trước lần chuyển dữ liệu cuối. Nếu cả hai cùng chạy, một bài có thể được viết và gửi hai lần.

## 9. Việc cần bạn quyết định

Nếu bạn không có ý kiến khác, bản mới sẽ theo cột đề xuất.

| Câu hỏi | Đề xuất | Lý do |
|---|---|---|
| Next.js hay Nuxt? | Next.js | Mục 8.1 |
| Database? | **MySQL** (bạn đã chọn) | Chi tiết ở tài liệu 04 |
| Chuyển dữ liệu cũ sang? | Có | Giữ token, khóa ký, lịch sử bài và hạn mức của khách |
| Loại nhà cung cấp AI? | **Chỉ API tương thích OpenAI**: tên, Base URL, key (bạn đã chọn) | Xem mục 4 của tài liệu 05 |
| Giữ chức năng đối tác? | **Bỏ.** Thay bằng hai chế độ bàn giao, chọn bằng env `CRM_MODE` | Bạn chỉ có hai trường hợp: người dùng cuối và công ty có nhiều khách. Xem [05-che-do-ban-giao.md](05-che-do-ban-giao.md) |
| Giữ cơ chế trình duyệt ký từng yêu cầu? | Bỏ; dùng cookie phiên, chống CSRF, OTP và hỏi lại mật khẩu cho thao tác nhạy cảm | Đơn giản hơn và cho phép Next.js tải dữ liệu ở server. Đổi lại, kẻ lấy được cookie sẽ dùng được phiên, điều mà bản cũ chặn |
| Worker chạy ở đâu? | VPS hoặc máy chủ chạy container | Worker cần chạy liên tục; tài liệu cũ ghi gói Vercel Hobby chỉ đủ khoảng 17,5 ngày mỗi tháng |
| Cho khách cá nhân thêm viết lại, PDF, điểm SEO? | Có | Chức năng đã có sẵn ở phía admin |

## 10. Cần làm ngay ở bản cũ

Ba file `src/api/crm-send.ts`, `src/api/crm-bulk-delete.ts`, `src/article-delivery.ts` và hai file giao diện `web/src/BulkDelete.tsx`, `web/src/SendArticle.tsx` đang được dùng nhưng **chưa đưa vào git**. Nên commit trước khi bắt đầu viết lại, để không mất chức năng gửi bài và xóa nhiều.
