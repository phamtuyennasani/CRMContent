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
| Giá gói, ghi nhận thanh toán, báo cáo Doanh thu | Không | Có |
| Email nhắc khách về gói | Không | Có |
| Email cảnh báo hệ thống cho quản trị | Có | Có |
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
2. Tạo [gói dịch vụ](#gói-dịch-vụ-theo-số-ngày) với số ngày và số Credit hoặc số bài.
3. Tạo khách hàng và đăng ký gói cho khách, tạo website cho khách, và cấp tài khoản nếu cần.
4. Admin viết giùm khách trong CRM. Bài trừ vào hạn mức của khách đó.
5. Khách đăng nhập tự viết bằng hạn mức được cấp, hoặc tự thêm nhà cung cấp API riêng để viết mà không trừ hạn mức.

## 4. Nhà cung cấp API

Chỉ dùng **một loại: API tương thích OpenAI**, thêm được **nhiều nhà cung cấp**. Mỗi nhà cung cấp cần ba thông tin: **tên, Base URL, key**. Admin và khách hàng dùng cùng một form.

- Bỏ phần gọi riêng cho OpenAI, Anthropic, xAI và đồng bộ giá xAI. Mã worker chỉ còn một đường gọi AI.
- Vẫn dùng được các hãng đó nếu họ có địa chỉ tương thích OpenAI. Phải thử từng model thật trước khi bàn giao, vì mức tương thích mỗi nơi khác nhau.
- Chế độ `company`: nhà cung cấp phải trả số token đã dùng thì mới tính được Credit và chi phí. Nếu một lần gọi thành công không trả số token, bài dùng gói Credit sẽ vào "Chờ đối soát". Nút "Kiểm tra model" phải kiểm tra cả điều này.
- Model lấy từ `GET {base_url}/models`, người dùng chỉ tích chọn. Nhà cung cấp không hỗ trợ `/models` thì không dùng được.
- Base URL phải là `https://` công khai. CRM chặn địa chỉ nội bộ (localhost, 10.x, 192.168.x, 169.254.x...) và không theo chuyển hướng, để key không bị gửi nhầm chỗ và không ai dùng CRM dò mạng nội bộ. Máy chủ AI tự dựng trong mạng LAN: quản trị bật `AI_ALLOW_PRIVATE_NETWORK=true`. Key riêng của khách luôn bị chặn, không theo biến này.

**Giá model chỉ có ở chế độ `company`**, vì chỉ nơi này cấp số bài hoặc Credit cho khách. Trang **Bảng giá** có hai loại giá, đặt độc lập với nhau:

| Loại | Dùng để | Đơn vị |
|---|---|---|
| **Giá Credit** | Trừ Credit của khách dùng gói theo Credit | Credit cho 1 triệu token (model viết bài), Credit cho 1 ảnh (model tạo ảnh) |
| **Giá vốn AI** | Báo cáo chi phí công ty trả nhà cung cấp | VND hoặc USD |

### Giá Credit và cách trừ Credit

- Credit của một bài = (token vào + token ra) × giá Credit của model viết ÷ 1.000.000 + số ảnh tạo được × giá Credit của model ảnh. Làm tròn 2 chữ số lẻ, có dùng thì trừ tối thiểu 0,01 Credit.
- Ví dụ: model viết 50 Credit/1M token, model ảnh 2,5 Credit/ảnh. Bài dùng 43.234 token và 1 ảnh bị trừ 2,16 + 2,5 = 4,66 Credit.
- Model chưa có giá Credit thì khách dùng gói theo Credit không chọn được. Các gói khác không cần giá này.
- Khi nhận bài, CRM giữ trước mức trần: token tối đa của dàn ý, bài viết và 2 lượt sửa SEO, cộng số ảnh sẽ tạo, làm tròn lên Credit nguyên. Viết xong thì trừ số thật và hoàn phần dư. Credit của gói không đủ thì lấy từ [Credit mua thêm](#credit-mua-thêm).
- Giá Credit được chốt lúc nhận bài. Đổi giá chỉ áp dụng cho bài tạo sau đó. Khi đổi giờ một lịch chưa viết, CRM tính lại theo giá hiện tại.
- Lần gọi AI bị lỗi hoặc bị cắt mà nhà cung cấp không báo số token thì không tính cho khách. Ảnh có gọi AI nhưng không lưu được tệp cũng không tính.
- Thiếu số token của một lần gọi thành công, hoặc số Credit thật vượt khoản giữ, thì khoản đó vào **Chờ đối soát**. Quản trị nhập số Credit sẽ trừ ở trang khách hàng.
- **Giá bán 1 Credit** (đồng) trong gói của khách chỉ để khách tham khảo và để giữ tương thích API. Giá này không đổi số Credit bị trừ.
- Khoản giữ tạo trước khi có giá Credit vẫn chốt theo cách cũ: chi phí đồng chia cho giá trị 1 Credit.

### Gói dịch vụ theo số ngày

Công ty tạo gói ở trang **Gói dịch vụ**: tên, số ngày sử dụng, rồi số Credit hoặc số bài và số ảnh. Sau đó bấm **Đăng ký gói** ở trang khách hàng.

- Thời gian tính từ lúc đăng ký và cộng đúng số ngày của gói. Gói 30 ngày đăng ký lúc 10:00 ngày 15/12 hết hạn lúc 10:00 ngày 14/01. Không theo tháng dương lịch và không cấp lại giữa chừng.
- Hạn mức dùng cho cả gói. Có thể đặt thêm giới hạn mỗi ngày; để trống là không giới hạn theo ngày. Phần chưa dùng hết hiệu lực cùng với gói.
- Khách còn gói thì phải chọn thời điểm bắt đầu gói mới. **Nối tiếp**: bắt đầu khi gói cuối cùng hết hạn. **Ngay bây giờ**: gói đang dùng dừng lại, phần chưa dùng không chuyển sang gói mới; bài đã nhận vẫn viết bình thường.
- **Tự gia hạn** là công tắc trong form đăng ký, mặc định tắt. Đổi lại được bất cứ lúc nào ở trang khách hàng, khi gói chưa hết hạn.
  - Tắt: hết hạn là khách không viết thêm bằng key của công ty, cho tới khi được đăng ký lại.
  - Bật: đúng lúc hết hạn, chu kỳ mới bắt đầu với cùng số ngày và cấp lại đủ hạn mức. Phần chưa dùng của chu kỳ cũ không cộng sang. Việc này lặp lại cho tới khi tắt.
  - Chu kỳ mới giữ nội dung gói lúc đăng ký, kể cả khi gói trong danh mục đã sửa hoặc xóa. Muốn khách dùng nội dung mới thì đăng ký lại.
  - Khách có gói **Nối tiếp** thì gói đó thay cho chu kỳ tự gia hạn. Dừng gói, hoặc đổi khách sang cách dùng khác, cũng tắt tự gia hạn.
  - Chu kỳ mới bắt đầu ở trạng thái chưa trả tiền và khách vẫn dùng được. Không muốn cho dùng tiếp khi chưa trả thì tắt tự gia hạn, hoặc dừng gói. Xem [Giá gói và thanh toán](#giá-gói-và-thanh-toán).
- Bài hẹn giờ tính vào gói phủ giờ hẹn. Giờ hẹn nằm ngoài mọi gói thì không tạo được lịch. Gói đang bật tự gia hạn thì hẹn được vào các chu kỳ sau, trừ vào hạn mức của chu kỳ đó; còn bài hẹn như vậy thì chưa tắt được tự gia hạn.
- Sửa hoặc xóa gói trong danh mục không đổi gói khách đã đăng ký.
- Khách hết hạn gói vẫn đăng nhập và xem bài được, nhưng không viết thêm bằng key của công ty.
- Khách **Chỉ dùng API key riêng** và khách **Không giới hạn** không cần gói. Nếu có đặt số ảnh cho hai nhóm này thì số ảnh vẫn tính theo tháng dương lịch.

Khi nâng cấp từ bản dùng hạn mức tháng, mỗi khách theo số bài hoặc Credit được chuyển thành một gói 30 ngày kể từ lúc nâng cấp với đúng hạn mức tháng cũ, phần đã dùng trong tháng vẫn tính. Khách có ngày hết hạn sớm hơn thì giữ ngày đó. Hạn mức cũ tự cấp lại mỗi tháng, nên khách không có ngày hết hạn được bật sẵn tự gia hạn.

### Giá gói và thanh toán

CRM không thu tiền. Công ty nhận tiền bên ngoài rồi ghi lại, để biết khách nào còn nợ và mỗi khách lãi hay lỗ.

- Gói có **Giá gói**. Nhập 0 nếu miễn phí, bỏ trống nếu không theo dõi thanh toán. Khi đăng ký có thể sửa **Khách phải trả** cho riêng khách đó và chọn **Khách đã trả đủ tiền**.
- Mỗi chu kỳ có giá và số tiền đã trả riêng. Chu kỳ tự gia hạn giữ giá của chu kỳ trước. Sửa giá trong danh mục không đổi lần đã đăng ký.
- Bấm **Thanh toán** ở mục Gói đã đăng ký để ghi:
  - **Nhận tiền**: trả một phần hoặc trả đủ, không nhận quá số còn phải trả. Sửa được giá phải trả của chu kỳ đó.
  - **Hoàn tiền**: trả lại khách. Doanh thu giảm, khách không nợ lại.
  - **Sửa nhập nhầm**: bớt số đã ghi thừa. Khách vẫn phải trả khoản đó.
- Còn nợ không chặn khách viết bài và không dừng tự gia hạn. Số nợ hiện ở danh sách khách hàng, trang khách hàng và trang Doanh thu. Khách không thấy số nợ này.
- Gói đăng ký trước khi có chức năng này chưa có giá nên không tính là nợ. Bấm **Thanh toán** để đặt giá.

### Báo cáo Doanh thu

Trang **Doanh thu** xem theo tháng, giờ Việt Nam:

| Cột | Cách tính |
|---|---|
| Tiền gói | Tiền nhận trừ tiền hoàn, theo ngày nhận hoặc hoàn đã nhập |
| Credit mua thêm | Số tiền nhập khi thêm hoặc trừ bớt Credit, theo ngày thêm |
| Chi phí AI | Mọi lần gọi bằng key của công ty trong tháng, gồm bài lỗi, bài đã xóa, phân tích từ khóa và khách Không giới hạn |
| Lãi gộp | Tiền gói + Credit mua thêm − Chi phí AI. Chưa tính máy chủ, nhân sự và thuế |
| Còn nợ | Tính tới hôm nay, không theo tháng đang xem |

Lần gọi chưa có chi phí, thường do model chưa có giá vốn, được đếm riêng và cảnh báo vì lãi thực tế thấp hơn số hiện ra. Xóa khách hàng thì số tiền và chi phí của khách gộp vào dòng "Khách đã xóa".

### Nhắc khách về gói

Khi đã cấu hình SMTP, CRM gửi email cho khách trong hai trường hợp:

- **Sắp hết hạn**: mặc định còn 3 ngày. Không gửi khi gói đang bật tự gia hạn hoặc đã có gói nối tiếp. Gói ngắn ngày chỉ nhắc khi đã qua nửa thời gian.
- **Sắp hết số bài hoặc số Credit**: mặc định còn từ 10%, hoặc còn 1 bài. Số Credit tính cả Credit mua thêm; mua thêm rồi lại sắp hết thì nhắc lần nữa.

Mỗi lần đăng ký nhắc mỗi loại một lần. Email gửi tới địa chỉ của khách hàng, không có thì gửi tới email đã xác minh của tài khoản đăng nhập. Đổi mức nhắc hoặc tắt ở Cài đặt → Thông báo.

### Credit mua thêm

Khách dùng hết Credit của gói có thể mua thêm. CRM không thu tiền: công ty nhận tiền của khách, rồi bấm **Thêm Credit** ở trang khách hàng.

| | Credit theo gói | Credit mua thêm |
|---|---|---|
| Hết hạn | Khi gói hết hạn | Không |
| Giới hạn theo ngày | Nếu gói có đặt | Không |
| Thứ tự dùng | Trước | Khi Credit của gói, hoặc giới hạn trong ngày, không đủ |

- Một bài có thể dùng cả hai. Ví dụ gói còn 6 Credit, bài cần giữ 10: CRM giữ 6 từ gói và 4 từ phần mua thêm. Viết xong hết 7 Credit thì trừ 6 của gói và 1 mua thêm, hoàn lại 3 vào Credit mua thêm.
- Khi một bài cần tới Credit mua thêm, form viết bài và widget hiện công tắc **Dùng Credit mua thêm**, mặc định bật. Tắt thì bài chỉ dùng Credit của gói, thiếu thì không gửi được. Lựa chọn lưu theo từng bài: đổi giờ, tạo lại ảnh và đối soát của bài đó đều theo; khi viết lại, CRM hỏi lại.
- Nhập nhầm hoặc trả lại tiền thì chọn **Trừ bớt**. Không trừ được quá phần khách chưa dùng. Mỗi lần thêm hoặc trừ đều lưu lại, không sửa hay xóa được.
- Gói hết hạn hoặc khách đổi sang gói khác thì Credit mua thêm vẫn được giữ, nhưng chỉ dùng tiếp khi khách có gói Theo Credit còn hiệu lực.
- Khi đối soát vượt khoản giữ, phần vượt lấy từ gói đã giữ cho bài đó trước, thiếu mới lấy từ Credit mua thêm.

### Giá vốn AI

- Chế độ `single`: không nhập giá, không tính chi phí, chọn model xong là viết được.
- `/models` chuẩn của OpenAI không có giá, nên giá nhập tay. Mọi gói vẫn viết được khi chưa có giá vốn, chỉ là báo cáo chi phí ghi "Chưa có giá".

- **Bài khách viết bằng key riêng không tính giá**, kể cả khi model trùng tên với model công ty đã nhập giá. Bài này không trừ hạn mức, không cộng vào báo cáo chi phí và không bị báo "Chưa có giá". Vẫn đếm vào số bài đã viết.

**Hai cách nhập giá**, đều tính trên 1 triệu token (M):

| Cách | Công thức |
|---|---|
| Giá In / Out riêng | (token In × giá In + token Out × giá Out) ÷ 1.000.000 |
| Một giá chung | (token In + token Out) × giá ÷ 1.000.000 |

- Model tạo ảnh dùng cách thứ ba: giá mỗi ảnh. Xem [06-tao-anh.md](06-tao-anh.md).
- Token đọc từ cache tính như token In. Token suy luận đã nằm trong token Out, không cộng lần nữa.
- Giá nhập bằng VND hoặc USD, lưu kèm tỷ giá lúc nhập.

## 5. Quy tắc kỹ thuật

1. **Chặn ở máy chủ, không chỉ ẩn menu.** API của chức năng đang tắt trả 404.
2. **Đọc `CRM_MODE` lúc khởi động, không phải lúc build.** Đổi chế độ chỉ cần sửa env rồi khởi động lại.
3. **Thiếu hoặc sai giá trị thì không khởi động**, kèm thông báo rõ. Không tự đoán chế độ.
4. CRM và worker phải cùng chế độ. CRM ghi chế độ đang chạy vào `system_meta`; worker thấy khác thì dừng và báo lỗi.
5. API `/v1`, widget và webhook giống nhau ở cả hai chế độ.

## 6. Cảnh báo hệ thống

Có ở cả hai chế độ. Email gửi tới địa chỉ đặt ở Cài đặt → Thông báo, để trống thì gửi tới mọi quản trị có email đã xác minh.

| Sự cố | Ai kiểm tra | Khi nào báo |
|---|---|---|
| Worker dừng | Máy chủ CRM, mỗi phút | Không còn tín hiệu của worker, chờ thêm 5 phút |
| Trang CRM không mở được | Worker, mỗi phút, mở `PUBLIC_URL/healthz` | 3 lần liên tiếp |
| Nhà cung cấp AI lỗi | Worker, mỗi phút | 5 lần gọi gần nhất đều lỗi, hoặc 2 lần nếu key bị từ chối. Không tính key riêng của khách |

- Mỗi sự cố gửi một email lúc phát hiện, nhắc lại sau mỗi 24 giờ nếu chưa hết, và một email khi đã khắc phục. Sự cố đang diễn ra cũng hiện ở trang Tổng quan.
- Gửi email lỗi thì thử lại tối đa 5 lần trong 24 giờ. Kết quả xem ở Cài đặt → Thông báo.
- Email cảnh báo và email nhắc khách chỉ gửi khi `NODE_ENV=production`, để máy phát triển dùng dữ liệu sao chép không gửi nhầm cho khách. Nút **Gửi thử** dùng được ở mọi nơi.
- Cả máy chủ ngừng chạy, mất mạng hoặc database dừng thì CRM không gửi được gì. Muốn biết cả trường hợp này, cho một dịch vụ theo dõi bên ngoài mở `/healthz`: mã 200 khi CRM và worker đều chạy, mã 503 khi có phần đã dừng. Địa chỉ này không cần đăng nhập và chỉ trả hai trạng thái đó.

## 7. Đổi chế độ sau khi bàn giao

| Đổi | Kết quả |
|---|---|
| `single` → `company` | Dữ liệu giữ nguyên. Khách hàng ẩn hiện ra thành khách đầu tiên, đổi tên và đăng ký gói được. Phải đặt giá Credit cho model trước khi bán gói Credit; bài viết trước đó không có chi phí |
| `company` → `single` | Chỉ được khi có tối đa một khách hàng và khách đó không có tài khoản đăng nhập. Nếu không, hệ thống từ chối khởi động để không giấu dữ liệu |

Ở chế độ `single`, yêu cầu mới từ CRM, API và widget dùng gói không giới hạn của chủ website. Gói cũ của khách, thời hạn, số dư Credit và các giới hạn trong `company` được lưu lại để dùng khi chuyển về `company`. Việc chuyển chế độ không tự hoàn hay thu thêm các khoản đã ghi.

## 8. Tùy chọn gửi webhook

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

## 9. Cài đặt khi bàn giao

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
