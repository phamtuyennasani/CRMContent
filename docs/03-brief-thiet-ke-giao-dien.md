# Brief thiết kế giao diện: CRM viết bài AI

Tài liệu này mô tả đầy đủ chức năng để thiết kế giao diện. Người thiết kế không cần xem mã nguồn hay hệ thống cũ.

- Tên tạm của sản phẩm: **Bàn biên tập**.
- Ngôn ngữ giao diện: tiếng Việt.
- **[MỚI]** là chức năng hệ thống cũ chưa có, có thể bỏ nếu không cần. Mọi thứ còn lại là bắt buộc.
- Phần 9 là các lệnh thiết kế theo từng đợt.

---

## 1. Sản phẩm

CRM quản lý việc viết bài bằng AI cho nhiều website. Người dùng nhập từ khóa, AI tìm tư liệu, lập dàn ý, viết bài, chấm SEO, và tạo ảnh nếu được chọn. Bài hoàn tất được gửi về website của khách, ngay hoặc theo lịch.

Vòng đời một bài:

```text
Tạo yêu cầu → Chờ viết → Đang viết (5 bước, thêm 1 bước nếu tạo ảnh) → Đã viết → Chờ giao → Đang giao → Đã giao
                                  ↓                                      ↓
                               Lỗi viết                               Lỗi giao
```

**Việc viết và việc giao là hai trạng thái độc lập.** Một bài có thể "Đã viết" và "Lỗi giao" cùng lúc. Giao diện phải thể hiện cả hai.

## 2. Người dùng

### 2.1 Hai chế độ bàn giao

Sản phẩm được cài riêng cho từng đơn vị, mỗi bản chạy ở một chế độ cố định. Người dùng không đổi chế độ trên giao diện và không thấy dấu vết của chức năng đang tắt.

| Chế độ | Dành cho | Khác biệt |
|---|---|---|
| **Chủ website** (`single`) | Một người có một hoặc nhiều website | Gọn nhất. Không có khách hàng, gói, hạn mức, Credit, giá model, chi phí AI |
| **Công ty** (`company`) | Công ty có nhiều khách, mỗi khách có một hoặc nhiều website | Đầy đủ: thêm khách hàng, gói, hạn mức, Credit, giá model, chi phí AI, từ khóa |

Vai trò quản trị ở chế độ Chủ website chính là **chủ website**. Họ ít rành kỹ thuật.

### 2.2 Vai trò

| Vai trò | Họ là ai | Việc làm hằng ngày |
|---|---|---|
| **Quản trị** | Chế độ Công ty: nhân viên của công ty. Chế độ Chủ website: chính chủ website | Xem lỗi cần xử lý, tạo bài cho khách, quản lý khách, hạn mức, giá và cấu hình AI |
| **Khách cá nhân** (chỉ ở chế độ Công ty) | Khách hàng được cấp tài khoản, ít rành kỹ thuật | Viết bài, hẹn giờ đăng, xem còn bao nhiêu hạn mức |
| **Biên tập viên** | Người viết bài ngay trên website, gồm cả chủ website | Chỉ dùng cửa sổ "Viết bài AI" nhúng trong trang quản trị website của họ |

Mọi vai trò dùng CRM trên máy tính. **Không thiết kế giao diện điện thoại** cho CRM.

## 3. Menu

**Chế độ Chủ website:** Thống kê · Bài viết · Lịch · Website · Nhà cung cấp API · Cài đặt

Cài đặt có hai phần: **Cơ bản** (email gửi OTP, lưu trữ dữ liệu) và **Nâng cao** đóng sẵn (vận hành, trạng thái worker).

**Chế độ Công ty, vai trò quản trị**

| Nhóm | Mục |
|---|---|
| | Tổng quan · Lịch |
| Nội dung | Bài viết · Giao bài · Từ khóa |
| Khách hàng | Khách hàng · Gói dịch vụ · Doanh thu · Website |
| AI | Nhà cung cấp API · Bảng giá |
| Hệ thống | Worker · Cài đặt |

**Khách cá nhân:** Bài viết · Lịch · Website · Gói & API key

**Khung trang**
- Sidebar trái, luôn hiện.
- Thanh trên: đường dẫn trang, nút chính "Viết bài" dùng được ở mọi trang **[MỚI]**.
- Menu ảnh đại diện: Tài khoản, Đổi mật khẩu, Đăng xuất.

## 4. Nguyên tắc thiết kế

1. **Đây là công cụ làm việc.** Ưu tiên đọc nhanh, so sánh nhanh, ít cú bấm. Không cần hình minh họa trang trí.
2. **Mỗi trang có một hành động chính.** Các hành động khác nhẹ hơn về thị giác.
3. **Lỗi phải nói cách xử lý.** Ví dụ: "Website chưa xác nhận đã lưu bài. Kiểm tra cấu hình webhook rồi bấm Gửi lại."
4. **Không chỉ dùng màu để báo trạng thái.** Luôn kèm chữ hoặc biểu tượng.
5. **Không ẩn thông tin khi cửa sổ hẹp lại.** Bảng cuộn ngang thay vì bỏ cột.

**Ràng buộc kỹ thuật**
- Font hỗ trợ đủ dấu tiếng Việt. Chữ nhỏ nhất 13px, nội dung chính 14–16px. Số trong bảng dùng kiểu chữ số đều nhau.
- Độ tương phản chữ tối thiểu 4,5:1. Nút và ô nhập cao tối thiểu 36px.
- Chỉ cần giao diện sáng. Đặt màu theo biến để sau này thêm giao diện tối.
- Khung thiết kế: máy tính 1440px. Bố cục vẫn dùng được ở 1280px. Không làm bản điện thoại hay máy tính bảng.
- Định dạng: `15/12/2026 09:30` (giờ Việt Nam), `1.250.000 ₫`, `68.550 Credit`.

## 5. Từ điển nhãn

Chỉ dùng đúng các nhãn này ở mọi màn hình.

| Nhóm | Nhãn | Sắc thái |
|---|---|---|
| **Viết** | Chờ đến lịch · Chờ viết | Chờ |
| | Đang nghiên cứu · Đang lập dàn ý · Đang viết nội dung · Đang kiểm tra SEO · Đang chỉnh sửa SEO · Đang tạo ảnh (2/3) **[MỚI]** | Đang chạy |
| | Đã viết | Thành công |
| | Lỗi viết | Lỗi |
| | Đã hủy | Trung tính |
| **Giao** | Chưa gửi · Đã hủy đăng · Đã xóa lịch sử giao | Trung tính |
| | Chờ giao | Chờ |
| | Đang giao | Đang chạy |
| | Đã giao | Thành công |
| | Lỗi giao | Lỗi |
| **Credit** | Đang giữ | Chờ |
| | Đã dùng · Đã hoàn | Trung tính |
| | Chờ đối soát | Cần chú ý |
| **Phân tích từ khóa** | Đang chờ · Đang chạy · Hoàn tất · Có một phần · Lỗi · Đã hủy | Theo nghĩa |

**Đơn vị hạn mức:** "bài" (gói theo số bài) và "Credit" (gói theo chi phí AI). Không dùng từ "tín dụng".

**Nguồn tạo bài:** Viết ngay · Lên lịch · Viết lại · Bản dịch.

## 6. Thành phần dùng chung

| Thành phần | Yêu cầu |
|---|---|
| **Bảng danh sách** | Ô tìm kiếm, bộ lọc nhanh, bộ lọc thêm (hiện số bộ lọc đang bật), thẻ bộ lọc có nút xóa, phân trang "Trang trước / Trang sau". Không biết tổng số trang |
| **Chọn nhiều** | Chọn được qua nhiều trang, tối đa 100. Thanh thao tác chỉ hiện khi đã chọn. Hộp xác nhận liệt kê từng mục. Kết quả có thể thành công một phần, phải hiện lý do từng mục không xóa được |
| **Nhãn trạng thái** | Theo mục 5. Trạng thái đang chạy có chuyển động nhẹ |
| **Dòng thời gian bài viết** | Các bước viết và giao, bước hiện tại, giờ từng bước, lỗi tại đúng bước |
| **Thanh hạn mức** | Ba phần: đã dùng, đang giữ, còn lại. Kèm ngày gói hết hạn, hoặc ngày tự gia hạn |
| **Ô hiện khóa bí mật** | Chỉ hiện một lần. Có nút sao chép. Không đóng khi bấm ra ngoài; phải bấm "Tôi đã lưu" |
| **Danh sách việc cần làm** | Các bước cấu hình có trạng thái xong hoặc chưa và nút làm ngay |
| **Hộp xác nhận xóa** | Nêu chính xác cái gì mất và cái gì được giữ |
| **Form cài đặt** | Báo có thay đổi chưa lưu, hỏi trước khi rời trang, báo khi người khác vừa sửa cùng cấu hình |
| **Chỉ báo cập nhật trực tiếp** | Trực tiếp · Đang kết nối lại · Chưa cập nhật được |
| **Khối mã** | Có nút sao chép |

**Mỗi màn hình cần đủ các trạng thái:** đang tải lần đầu, có dữ liệu, trống vì chưa có gì (kèm nút bắt đầu), trống vì bộ lọc (kèm nút xóa lọc), lỗi tải (kèm nút Tải lại).

---

## 7. Màn hình

### 7.1 Đăng nhập

**Bước 1, mật khẩu:** Tên đăng nhập, Mật khẩu, ô chọn "Ghi nhớ đăng nhập" (tối đa 30 ngày), nút "Đăng nhập".

**Bước 2, OTP (chỉ trên thiết bị mới):**
- "Nhập mã 8 chữ số đã gửi tới q***@example.com".
- Đếm ngược hiệu lực 10 phút. "Gửi lại mã sau 60s".
- Ô chọn "Không hỏi lại OTP trên thiết bị này trong 30 ngày". Nút "Đổi tài khoản".

**Trạng thái lỗi:** sai mật khẩu, sai mã, mã hết hạn, thử quá nhiều lần, tài khoản bị khóa, hết phiên đăng nhập, hệ thống chưa gửi được email.

### 7.2 Tổng quan (quản trị)

Câu hỏi cần trả lời trong 5 giây: *Có gì hỏng không? Hôm nay chạy đến đâu?*

**Bộ lọc:** khoảng ngày (Hôm nay, 14 ngày qua, Tháng này, tùy chọn), khách hàng, website.

| Khối | Nội dung |
|---|---|
| **Sự cố hệ thống** | Chỉ hiện khi worker dừng, trang CRM không mở được hoặc nhà cung cấp AI lỗi liên tục: tên sự cố, lúc bắt đầu, việc cần làm |
| **Cần xử lý** | Lỗi viết, Lỗi giao, Chờ phục hồi, Credit chờ đối soát **[MỚI]**, Lần gọi AI chưa có chi phí **[MỚI]**. Bấm để mở danh sách đã lọc. Không phụ thuộc khoảng ngày. Khi không có lỗi thì thu gọn thành một dòng |
| **Đang chạy** | Số bài đang viết, chờ viết, chờ giao, đang giao. Bài chờ lâu nhất. Danh sách bài đang viết: từ khóa, website, bước hiện tại, thời gian đã chạy |
| **Chỉ số trong kỳ** | Bài đã viết, Bài đã giao, Chi phí AI (VND), Khách hàng và website |
| **Biểu đồ sản lượng** | Theo ngày hoặc lũy kế |
| **Biểu đồ chi phí AI** | Theo ngày, đơn vị VND. Chỉ tính bài dùng key của hệ thống |
| **Lịch sắp tới** | 5 bài gần nhất: giờ, từ khóa, website |
| **Lỗi gần đây** | 5 lỗi mới nhất, gộp lỗi viết và lỗi giao, có nguyên nhân ngắn |

**Chế độ Chủ website, màn Thống kê:** bỏ bộ lọc khách hàng và khối Credit. Giữ: Cần xử lý, bài đang chạy, số bài đã viết và đã giao, số bài theo từng website **[MỚI]**, biểu đồ sản lượng, lịch sắp tới. **Không có giá model, chi phí AI hay tỷ giá** ở bất kỳ đâu trong chế độ này; người dùng xem chi phí trực tiếp ở nhà cung cấp API của họ.

**Lần đầu vào, chưa có dữ liệu [MỚI]:** danh sách việc cần làm gồm Cấu hình email OTP → Thêm nhà cung cấp API → Thêm website → Kết nối webhook (tùy chọn) → Viết bài đầu tiên.

### 7.3 Lịch (quản trị, khách cá nhân [MỚI])

- **Xem theo tháng:** mỗi ngày có ba số là Lên lịch, Đã viết, Đã giao.
- **Xem theo ngày:** 24 khung giờ với ba số trên.
- Bấm vào ngày hoặc giờ để xem danh sách bài **[MỚI]**.
- Tổng của tháng. Nút chuyển tháng, chuyển ngày, về hôm nay.
- Chú giải: Lên lịch tính theo giờ hẹn; Đã viết theo giờ hoàn tất; Đã giao theo giờ giao thành công đầu tiên.

### 7.4 Bài viết: danh sách (mọi vai trò)

**Hai cách xem:** "Từng lần viết" và "Nhóm theo bài gốc".

**Cột của Từng lần viết**

| Cột | Ghi chú |
|---|---|
| Từ khóa / tiêu đề | Dòng phụ: website và mã rút gọn |
| Trạng thái viết | |
| Trạng thái giao | Có ID bài trên website nếu đã giao |
| Nguồn | Viết ngay, Lên lịch, Viết lại, Bản dịch |
| Khách hàng | Ẩn với khách cá nhân và chế độ Chủ website |
| Model | |
| Thời gian | Giờ hẹn hoặc giờ tạo |
| Chi phí | Ẩn ở chế độ Chủ website. Quản trị: số tiền VND. Khách cá nhân: số bài hoặc số Credit. Bài viết bằng key riêng của khách luôn ghi "Key riêng", không có số tiền, với mọi vai trò |
| Thao tác | Một nút theo tình huống, còn lại trong menu |

**Nút theo tình huống:** "Gửi bài" (đã viết, chưa gửi), "Gửi lại" (lỗi giao), "Cấu hình webhook" (website chưa sẵn sàng), "Viết lại" (lỗi viết).

**Bộ lọc:** tìm từ khóa hoặc mã yêu cầu, trạng thái viết, trạng thái giao **[MỚI]**, nguồn, khách hàng, website, khoảng ngày. Có thể đến từ Tổng quan với bộ lọc đặc biệt: "Lịch đã quá giờ", "Chờ phục hồi", "Chưa có chi phí" (chỉ chế độ Công ty).

**Nhóm theo bài gốc:** tiêu đề bài gốc, website, các ngôn ngữ kèm trạng thái từng ngôn ngữ, số lần viết, ngày cập nhật. Mở rộng để xem từng phiên bản: ngôn ngữ, loại (Bản gốc, Bản dịch, Viết lại), trạng thái, giờ nhận, dịch từ lần viết nào.

**Khách cá nhân:** phía trên danh sách có thẻ số dư, ví dụ "68.550 / 200.000 Credit còn lại · 128.450 đã dùng · 3.000 đang giữ · Cấp lại 01/01".

**Trạng thái trống lần đầu:** nếu khách chưa có website, hướng dẫn "Thêm website đầu tiên".

### 7.5 Viết bài: form tạo (mọi vai trò)

Đây là form dùng nhiều nhất. Thiết kế thành trang hoặc ngăn kéo rộng. Không mất nội dung khi lỡ bấm ra ngoài.

**1. Thời điểm và gửi bài**

Hai lựa chọn độc lập: **Viết ngay / Lên lịch**, và công tắc **"Tự gửi về website khi viết xong"** **[MỚI]**.

| | Công tắc bật | Công tắc tắt |
|---|---|---|
| **Viết ngay** | Viết xong gửi luôn | Giữ trong CRM, gửi khi bấm Gửi bài |
| **Lên lịch** | Chọn tiếp: "Đăng đúng giờ hẹn" (viết trước 15 phút, hoặc 20 phút nếu tạo ảnh) hoặc "Đến giờ mới viết, xong thì gửi" | Đến giờ thì viết, giữ trong CRM |

- Mặc định: Viết ngay thì tắt, Lên lịch thì bật với "Đăng đúng giờ hẹn".
- Dưới công tắc luôn có một câu nói rõ kết quả, ví dụ: "Bài sẽ được gửi về mocan.example lúc 16/12/2026 09:00."
- Website chưa có webhook: công tắc bị khóa ở trạng thái tắt, kèm nút "Cấu hình webhook". Vẫn viết và lên lịch được.

**2. Nơi nhận:** Khách hàng (ẩn với khách cá nhân và chế độ Chủ website), Website.

**3. Nguồn thanh toán** (ẩn hoàn toàn ở chế độ Chủ website: luôn dùng nhà cung cấp của model đã chọn)

| Nguồn | Ai dùng | Hiển thị |
|---|---|---|
| Hạn mức của gói | Khách có gói theo số bài hoặc Credit | Số còn lại của gói phủ thời điểm đã chọn, ngày hết hạn hoặc ngày tự gia hạn, và số còn lại trong ngày nếu gói có giới hạn theo ngày |
| Key đã lưu | Khách cá nhân đã lưu key | Chọn trong các key đã lưu, key mặc định chọn sẵn |
| Nhập key cho bài này | Khách cá nhân; hoặc quản trị viết cho khách có gói "Chỉ dùng API key riêng" | Base URL (HTTPS), API key, rồi chọn model từ danh sách lấy về |

- Khách cá nhân tự chọn nguồn. Khách có gói vẫn dùng được key riêng; khi đó không trừ hạn mức.
- **Quản trị viết giùm khách:** chọn khách hàng trước, form hiện ngay số bài hoặc Credit còn lại của khách đó. Bài viết giùm trừ vào hạn mức của khách. Không bao giờ tự dùng key riêng của khách.

**4. Nội dung**

| Trường | Quy định |
|---|---|
| Một bài / Nhiều bài | Hai nút chọn ở đầu mục. Ẩn khi form mở từ một kết quả phân tích từ khóa |
| Từ khóa | Bắt buộc, tối đa 500 ký tự |
| Danh sách từ khóa (Nhiều bài) | Mỗi dòng một từ khóa, tối đa 50 mỗi lần. Tự bỏ dòng trống và dòng trùng, báo số dòng đã bỏ. Mọi lựa chọn còn lại dùng chung cho cả lô |
| Model AI | Danh sách có tìm kiếm. Gói Credit hiện thêm "Giữ 1.500 Credit" ở mỗi model |
| Độ dài | Số nguyên 600–2.500 từ, hoặc thấp hơn theo gói. Mặc định 1.200 |
| Giọng văn | Thân thiện, Chuyên nghiệp, Tư vấn, Thuyết phục, Trang trọng, Hài hước |
| Phong cách | Hướng dẫn, SEO, Chuyên gia, Kể chuyện, Danh sách, Tin tức |
| Dùng dữ liệu tìm kiếm web | Bật mặc định |
| **Tạo ảnh cho bài viết [MỚI]** | **Chỉ hiện khi đã cài API tạo ảnh.** Ô tích, mặc định tắt. Ghi chú: "1 ảnh đại diện và 2 ảnh trong bài". Khi tích thì hiện ô chọn model ảnh, chọn sẵn model mặc định. Gói Credit hiện số Credit giữ thêm |
| Hướng dẫn thêm | Tùy chọn, tối đa 4.000 ký tự |

**5. Tóm tắt trước khi gửi:** website, thời điểm, số bài hoặc Credit sẽ giữ. Giải thích ngắn: "Chỉ trừ chi phí AI phát sinh, phần dư được hoàn lại."

**Nhiều bài**
- Viết ngay: cả lô vào hàng chờ, viết lần lượt.
- Lên lịch: chọn giờ của bài đầu tiên, số bài mỗi ngày (1–10) và khoảng cách giữa các bài trong ngày (30 phút đến 6 giờ, cả ngày phải nằm trong 24 giờ). Ngày sau lặp lại đúng các giờ của ngày đầu. Form hiện bảng xem trước giờ của từng từ khóa.
- Tóm tắt hiện số bài, khoảng thời gian từ bài đầu đến bài cuối và mức giữ của cả lô. Nút ghi rõ số bài, ví dụ "Lên lịch 12 bài".
- Tạo được hết hoặc không bài nào: một từ khóa lỗi thì cả lô không được tạo, lỗi ghi rõ bài thứ mấy. Bấm lại cùng danh sách không tạo bài trùng.
- Tạo xong ở lại form, báo "Đã lên lịch 12 bài" kèm liên kết Xem lịch (hoặc Xem danh sách bài), xóa danh sách và giữ các lựa chọn để tạo lô tiếp.

**Tình huống cần vẽ**
- **Chưa cài API tạo ảnh: ẩn hẳn ô tạo ảnh**, không để ô bị khóa. Viết bằng key riêng thì xét theo model ảnh riêng của khách đó.
- Ô tạo ảnh bị khóa, chỉ khi đã cài nhưng model ảnh chưa có giá mà khách dùng gói Credit.
- Hết hạn mức của gói, hoặc hết giới hạn trong ngày.
- Không đủ Credit cho model đã chọn: gợi ý đổi model, rút ngắn bài hoặc dùng key riêng.
- Credit của gói không đủ nhưng còn Credit mua thêm: hiện công tắc "Dùng Credit mua thêm" (mặc định bật) kèm số Credit gói còn thiếu. Tắt thì khóa nút viết, gợi ý bật lại, đổi model, giảm độ dài, hoặc hẹn sang ngày khác khi chỉ thiếu do giới hạn mỗi ngày.
- Chưa có gói, hoặc gói hết hạn trước ngày đã chọn mà không bật tự gia hạn.
- Mất kết nối khi gửi: "Chưa nhận được xác nhận. Giữ nguyên nội dung và bấm lại, hệ thống sẽ không tạo bài trùng."
- Mở từ màn Từ khóa: đã điền sẵn từ khóa và ngôn ngữ, có ghi chú nguồn đề xuất.

### 7.6 Chi tiết bài viết (trang riêng, mọi vai trò)

Màn quan trọng nhất. Người dùng vào đây để **đọc bài và quyết định gửi**.

**Đầu trang:** tiêu đề, trạng thái viết, trạng thái giao, website, ngôn ngữ, điểm SEO. Nếu có ảnh lỗi thì thêm nhãn "Thiếu 1 ảnh" kèm nút Tạo lại.

**Hành động chính theo trạng thái**

| Tình trạng | Nút chính | Nút phụ |
|---|---|---|
| Chờ đến lịch, chờ viết | Không có | Bật/tắt tự gửi, Hủy lịch, Xóa khỏi hàng chờ |
| Đang viết | Không có, hiện dòng thời gian | Bật/tắt tự gửi |
| Đã viết, chưa gửi | Gửi bài | Sửa bài, Làm mới, Viết lại, Sao chép HTML, Xuất PDF, Xóa bài |
| Đã viết, chờ đến giờ đăng | Không có, hiện giờ sẽ gửi | Hủy đăng (bài vẫn giữ trong CRM), Viết lại, Sao chép HTML, Xuất PDF |
| Đã viết, website chưa cấu hình | Cấu hình webhook | Viết lại, Sao chép HTML, Xuất PDF, Xóa bài |
| Đang giao | Không có | Sao chép HTML, Xuất PDF |
| Lỗi giao | Gửi lại | Xem lỗi, Cấu hình webhook |
| Đã giao | Không có | Sửa bài, Làm mới, Viết lại, Gửi bản cập nhật, Sao chép HTML, Xuất PDF, Xóa bài |
| Đã giao, đã sửa sau lần gửi gần nhất | Gửi bản cập nhật (trong ô "Website đang hiện bản cũ") | Như trên |
| Lỗi viết | Viết lại | Xóa |

Không xóa được bài đang viết, đang giao hoặc còn Credit chờ đối soát. Nút xóa bị khóa phải nói rõ lý do.

**Tab 1. Bài viết (mặc định)**
- Nội dung bài trình bày như một trang đọc: tiêu đề, tóm tắt, H2, H3, danh sách, bảng, liên kết. Bài có tạo ảnh thì hiện ảnh đại diện trên đầu và 2 ảnh trong nội dung; vẽ cả bài có ảnh và không có ảnh.
- Bên cạnh: Tiêu đề SEO, Mô tả SEO, Slug, Từ khóa chính, Từ khóa liên quan, số từ. Mỗi mục có nút sao chép.
- Nhắc kiểm tra trước khi xuất bản: "Bài được tạo với hỗ trợ AI. Hãy đối chiếu dữ kiện, tiêu đề và liên kết."
- Chuyển nhanh giữa các ngôn ngữ và các phiên bản của cùng bài.

**Tab 2. Biên tập**
- **Hình ảnh [MỚI]** (chỉ khi bài có tạo ảnh): 3 thẻ ảnh gồm Ảnh đại diện, Ảnh 1, Ảnh 2. Mỗi thẻ có ảnh, vị trí trong bài, chữ thay thế, mô tả ảnh (prompt) tiếng Anh thu gọn. Thao tác: Sửa mô tả và tạo lại, Sửa chữ thay thế, Bỏ khỏi bài, Tải ảnh. Trạng thái từng ảnh: Đang tạo, Đã tạo, Lỗi (kèm lý do). Khi tạo lại vẫn hiện ảnh cũ cho tới khi có ảnh mới. Gói Credit phải báo số Credit trước khi tạo lại.
- **Kiểm tra SEO:** điểm /100, số tiêu chí đạt, danh sách tiêu chí với 4 mức Đạt, Cần xem lại, Tham khảo, Chưa áp dụng. Kèm số từ, số ký tự tiêu đề và mô tả, mật độ từ khóa, kết quả lượt tự sửa SEO.
- **Dàn ý:** ý định tìm kiếm, đối tượng đọc, góc tiếp cận, câu hỏi cần giải đáp. Từng phần có mục đích, số từ dự kiến, đề mục phụ, dữ kiện tham khảo.
- **Nguồn nghiên cứu:** câu truy vấn, danh sách nguồn (tên, trích đoạn, liên kết, ngày).
- **Liên kết nội bộ:** số ứng viên, số đã dùng, số bị loại, bảng chữ liên kết và URL.
- **Bản gốc để dịch:** chỉ có ở bản dịch. Nên xem song song với bản dịch **[MỚI]**.

**Tab 3. Giao bài:** từng lượt giao (Bài đã viết, Bài làm mới, Bản cập nhật hoặc Báo lỗi viết; lượt ghi đè ghi rõ mã bài bị ghi đè), trạng thái, số lần gửi, mã HTTP, ID bài trên website, giờ xác nhận, lần thử tiếp theo, lịch sử từng lần gửi và lỗi.

**Tab 4. Kỹ thuật (quản trị)**
- Yêu cầu gốc: mã yêu cầu, mã của website, khách hàng, model, nguồn key, từ khóa, giọng văn, phong cách, độ dài, hướng dẫn thêm, các mốc giờ, liên kết tới bài nguồn.
- Lần gọi AI: bước, model, trạng thái, giờ gọi, giờ xong, token, lỗi; chế độ Công ty có thêm chi phí và nguồn chi phí, trừ bài viết bằng key riêng của khách.
- Dữ liệu JSON.

**Hộp thoại Viết lại:** giải thích sẽ tạo phiên bản mới và giữ bản cũ; ô "Hướng dẫn viết lại" (tối đa 4.000 ký tự); với bài có ảnh, chọn "Dùng lại ảnh cũ" hoặc "Tạo ảnh mới"; thêm Base URL và API key nếu bài dùng key riêng.

**Sửa bài:** mở từ nút Sửa bài của bài đã viết xong (không mở khi bài đang được gửi đi). Trang sửa gồm tiêu đề, tóm tắt, nội dung với thanh công cụ (đậm, nghiêng, H2, H3, đoạn, hai kiểu danh sách, gắn và gỡ liên kết, hoàn tác, làm lại, Lưu) luôn nằm trên màn hình khi cuộn, và cột bên: tiêu đề SEO, mô tả SEO, đường dẫn, từ khóa liên quan. Dán vào nội dung chỉ lấy chữ thường. Ảnh không hiện trong khung sửa: ảnh được ghép theo đề mục khi xem và khi gửi. Lưu không gọi AI, không trừ hạn mức, chấm lại điểm SEO. Mỗi lần lưu giữ bản trước đó trong "Các bản trước" (bản AI viết luôn được giữ, cùng 19 bản gần nhất), mỗi bản có nút Khôi phục. Rời trang khi chưa lưu thì hỏi lại. Hai người cùng sửa: người lưu sau được báo bài đã thay đổi.

**Gửi bản cập nhật:** bài đã có trên website mà sửa trong CRM thì đầu trang hiện ô "Website đang hiện bản cũ" kèm nút Gửi bản cập nhật. Bản cập nhật ghi đè bài cũ trên website, không tạo bài mới. Website chưa nhận được thì hiện ô lỗi kèm lý do, bài cũ trên website giữ nguyên.

**Hộp thoại Làm mới:** dành cho bài đã viết xong. AI rà lại bài: giữ chủ đề, đề mục còn đúng và đường dẫn, sửa chỗ đã cũ, bổ sung phần còn thiếu. Có ô "Hướng dẫn làm mới", lựa chọn tạo ảnh mới, mức giữ hạn mức như Viết lại. Bài đã có trên website: báo "bản làm mới ghi đè bài #mã" và có ô "Tự gửi đè lên bài cũ khi viết xong". Bài chưa có trên website: bản làm mới được gửi như bài mới. Bản cũ vẫn giữ trong CRM; danh sách bài ghi nguồn là "Làm mới".

**Phân quyền:** khách cá nhân xem tab Bài viết và Giao bài. Tab Biên tập, nút Viết lại và Xuất PDF cho khách cá nhân là **[MỚI]**.

### 7.7 Giao bài (quản trị)

Chế độ Chủ website không có màn này: lỗi giao hiện ở Thống kê và bộ lọc của Bài viết, lịch sử gửi nằm trong chi tiết bài.

- **Cột:** bài viết, sự kiện (Bài đã viết, Bài làm mới, Bản cập nhật, Báo lỗi viết), trạng thái, website, số lần gửi, mã HTTP, ID bài, đã giao lúc, lần thử tiếp theo, thao tác.
- **Bộ lọc:** tìm kiếm **[MỚI]**, sự kiện, trạng thái, khách hàng, website, khoảng ngày.
- **Thao tác:** Gửi lại, Xóa lượt giao. Gửi lại bài đã giao phải cảnh báo có thể tạo bài trùng.
- **Chi tiết:** thông tin lượt giao, lỗi gần nhất, lịch sử gửi, liên kết về bài viết.
- Hệ thống tự gửi tối đa 4 lần, mặc định cách nhau 5 phút.

### 7.8 Từ khóa (quản trị)

Không có ở chế độ Chủ website.

**Form**

| Trường | Quy định |
|---|---|
| Khách hàng, Website | Website bắt buộc |
| Chủ đề hoặc sản phẩm | Bắt buộc, tối đa 80 ký tự |
| Thị trường | Việt Nam, Hoa Kỳ, Nhật Bản, Hàn Quốc, Trung Quốc, Lào, Campuchia, Nga |
| Ngôn ngữ | Việt, Anh, Nhật, Hàn, Trung giản thể, Lào, Khmer, Nga |
| Dạng gợi ý | Từ khóa liên quan, Câu hỏi của người tìm, Cụm từ mở rộng |
| Sản phẩm/dịch vụ thực tế | Tối đa 1.500 ký tự |
| Khách hàng mục tiêu | Tối đa 300 ký tự |
| Nhờ AI chọn và nhóm chủ đề | Tùy chọn, có tính phí, cần chọn model |

**Kết quả**
- Bảng: Từ khóa, Tìm kiếm/tháng, Xu hướng, Giá thầu đầu trang (USD), Cạnh tranh quảng cáo, nút Sao chép và Viết bài.
- Phần lớn từ khóa **không có số liệu**. Phải ghi "Chưa có", không hiện số 0.
- Cảnh báo số liệu chỉ để tham khảo; cảnh báo kết quả chưa đầy đủ.
- **Chủ đề AI đề xuất:** tiêu đề, ý định, từ khóa chính, lý do, góc viết, từ khóa liên quan, nút "Dùng để viết bài".
- Phí nguồn và phí AI của lượt phân tích.

**Đang chạy:** "Đang lấy gợi ý" rồi "Đang nhờ AI lọc chủ đề". Có nút hủy. Người dùng rời trang rồi quay lại được. **Lịch sử:** các lượt gần đây, bấm để mở lại.

### 7.9 Khách hàng (quản trị)

Không có ở chế độ Chủ website.

**Danh sách:** tìm theo tên, email, điện thoại. Cột: khách hàng, gói, ngày hết hạn, hạn mức còn lại của gói **[MỚI]**, số website, số bài đã viết, trạng thái đăng nhập.

**Chi tiết (trang riêng)**
- Thông tin liên hệ, ghi chú, tài khoản đăng nhập.
- Gói đang dùng và thanh hạn mức: cả gói, ảnh trong gói nếu có cấp số ảnh, và hôm nay nếu gói giới hạn theo ngày. Số ngày còn lại, ngày hết hạn, model được phép, độ dài tối đa, giá bán 1 Credit. Công tắc **Tự gia hạn** của gói cuối cùng, bấm là đổi ngay, kèm ngày bắt đầu chu kỳ mới hoặc ngày ngừng dùng.
- Nút **Đăng ký gói** (hoặc **Gia hạn / đổi gói** khi còn gói): chọn gói và xem trước ngày bắt đầu, ngày hết hạn. Khi khách còn gói, phải chọn **Nối tiếp** hoặc **Ngay bây giờ**; chọn ngay thì cảnh báo phần chưa dùng của gói cũ bị bỏ. Có công tắc **Tự gia hạn**, mặc định tắt với khách mới. Ô **Khách phải trả** lấy theo giá gói, sửa được, và ô chọn **Khách đã trả đủ tiền**.
- Còn nợ thì có cảnh báo số tiền ở trang chi tiết và dòng "Còn nợ" ở danh sách.
- Gói Theo Credit có thêm thẻ **Credit mua thêm** với nút **Thêm Credit**: số Credit, số tiền (gợi ý theo giá bán 1 Credit, sửa được), ghi chú nội bộ. Khi còn số dư thì chọn được **Trừ bớt** để sửa lần nhập nhầm hoặc ghi lại tiền trả khách; phải nhập lý do và không trừ quá phần chưa dùng.
- Tab: Website, Bài viết, Lịch sử hạn mức, Gói đã đăng ký (gói, người đăng ký, thời gian, đã dùng, trạng thái, thanh toán, nút **Thanh toán**, nút dừng gói hoặc hủy gói chờ; bên dưới là lịch sử thanh toán), Credit mua thêm (thời gian, số Credit, số tiền, ghi chú, người nhập), Chi phí AI.
- **Lịch sử hạn mức:** bài, website, ngày tính, số lượng, chi phí thật, trạng thái. Dòng "Chờ đối soát" có nút mở hộp **Đối soát Credit**: lý do (thiếu dữ liệu chi phí hoặc vượt khoản giữ), số AI báo, ô nhập "Số Credit sẽ trừ", nút "Chốt Credit". Chỉ chốt được một lần.

**Form thêm, sửa**
- Tên (bắt buộc), email, điện thoại, ghi chú.
- **Tài khoản đăng nhập** (bật hoặc tắt): tên đăng nhập 3–100 ký tự, mật khẩu 12–256 ký tự. Khi sửa: cho phép đăng nhập, đặt lại mật khẩu.
- **Cách dùng**, chọn một trong ba. Mỗi lựa chọn có mô tả ngắn và chỉ hiện trường liên quan:

| Cách dùng | Trường |
|---|---|
| Theo gói dịch vụ | Khi thêm khách: chọn gói để đăng ký luôn, hoặc để sau |
| Chỉ dùng API key riêng | Số ảnh/tháng (không bắt buộc) |
| Không giới hạn **[MỚI]** | Độ dài tối đa, hiệu lực từ, đến, số ảnh/tháng (không bắt buộc). Dùng key của hệ thống, không trừ hạn mức, vẫn ghi chi phí AI |

**Cho phép tạo ảnh [MỚI]:** công tắc, mặc định bật, chỉ hiện khi công ty đã cài API tạo ảnh. Tắt thì khách không tạo được ảnh bằng API của công ty, dù gói có cấp ảnh.

**Gói dịch vụ [MỚI]** (trang riêng, mục Khách hàng trên menu): danh sách gói công ty bán, gồm tên, thời hạn, hạn mức, giá gói và số khách đang dùng. Form thêm, sửa:

| Loại gói | Trường |
|---|---|
| Chung | Tên gói, giá gói (0 là miễn phí, bỏ trống là không theo dõi thanh toán), số ngày sử dụng, giới hạn mỗi ngày (không bắt buộc), độ dài tối đa (không bắt buộc) |
| Theo số bài | Số bài, số ảnh (0 là không cho tạo ảnh), model viết bài được dùng, model tạo ảnh được dùng (bắt buộc khi có cấp ảnh). Bài và ảnh tính riêng |
| Theo Credit | Số Credit, giá bán 1 Credit. Không chọn model: khách dùng được mọi model có giá Credit |

**Doanh thu [MỚI]** (trang riêng, mục Khách hàng trên menu): chọn tháng; các số tổng Tiền gói, Credit mua thêm, Chi phí AI, Lãi gộp, Khách còn nợ; bảng theo từng khách với cùng các cột. Lỗ thì hiện màu đỏ. Có cảnh báo khi còn lần gọi AI chưa có chi phí.

Chỉ xóa được khách khi không còn website và bài viết.

### 7.10 Website (mọi vai trò)

**Danh sách:** tìm theo tên, tên miền; lọc theo khách hàng. Cột: website, khách hàng, mức độ kết nối (ví dụ "3/4 bước"), số bài đã viết, lần kết nối gần nhất.

**Form thêm, sửa:** khách hàng (không đổi được khi sửa), tên hiển thị, tên miền, URL webhook nhận bài, URL danh mục liên kết.

**Chi tiết (trang riêng), tab Kết nối.** Trình bày thành danh sách việc cần làm:

| Bước | Trạng thái | Hành động |
|---|---|---|
| 1. Cấp token | Chưa cấp / Đã cấp (vài ký tự đầu) | Cấp, Đổi, Thu hồi |
| 2. Khóa ký API | Chưa có / Đã kích hoạt (vân tay khóa) | Tạo khóa ký, tải khóa riêng và xác nhận kích hoạt, hoặc nhập khóa công khai có sẵn. Có thể thay khóa. |
| 3. Nhận bài qua webhook | Thiếu URL / Thiếu khóa / Sẵn sàng | Sửa URL, Cấp khóa webhook |
| 4. Danh mục liên kết nội bộ (tùy chọn) | Chưa cấu hình / Đã đọc 128 trang / Lỗi | Kiểm tra danh mục |

- Mỗi bước có một câu giải thích dùng để làm gì. Bước 1 và 2 dành cho widget và API. Bước 3 dành cho gửi bài và hẹn giờ.
- Đổi token làm token cũ ngừng hoạt động ngay, phải cảnh báo trước.

**Tab Widget**
- Trạng thái sẵn sàng của widget trên tên miền.
- Khách cá nhân bật hoặc tắt "Cho widget dùng key đã lưu trong CRM". Có cảnh báo phí tính vào key của họ.

**Tab Hướng dẫn tích hợp**
- Chọn Laravel hoặc PHP thuần. Phiên bản, dung lượng, nút "Tải ZIP", "Kiểm tra cập nhật".
- Hướng dẫn theo từng bước, nhiều khối mã có nút sao chép. Nội dung dài, cần mục lục.

**Tab Bài viết:** các bài của website.

### 7.11 Nhà cung cấp API (quản trị)

**API viết bài** và **API tạo ảnh** có hai khu vực riêng. Mỗi khu vực cho phép thêm nhiều nhà cung cấp tương thích OpenAI và đặt model mặc định riêng. Giao diện giống nhau ở cả hai chế độ, trừ phần giá chỉ có ở chế độ Công ty.

**Form thêm nhà cung cấp**, ba trường bắt buộc:

| Trường | Ví dụ |
|---|---|
| Tên nhà cung cấp | OpenRouter |
| Base URL | `https://api.example.com/v1` |
| API key | Ẩn khi nhập, không hiện lại sau khi lưu |

Bấm "Kết nối": hệ thống gọi `/models` của nhà cung cấp bằng key vừa nhập. Lấy được danh sách thì lưu và sang bước chọn model. Không được thì giữ nguyên form và nói rõ: sai địa chỉ, sai key, máy chủ không phản hồi, hay nhà cung cấp không hỗ trợ `/models`.

**Chọn model** từ danh sách trả về, có ô tìm kiếm và cho phép tích nhiều model. Vì nhà cung cấp có thể trả về nhiều loại model, mặc định không tích sẵn model nào. Chỉ chọn model cho loại API đang kết nối. Có thể bấm **Chọn sau**.

Mỗi kết nối hiển thị tên, Base URL, key đã che và trạng thái (Hoạt động, Đang tắt, Lỗi key).

**Chi tiết nhà cung cấp**
- **Cập nhật API viết bài** và **Cập nhật API tạo ảnh** mở hai biểu mẫu độc lập. Cho phép trùng tên giữa hai loại API. Cần nhập key khi đổi Base URL.
- Mỗi kết nối có công tắc bật tắt riêng. Trong **Quản lý model**, bấm **Kiểm tra kết nối** hoặc **Chọn model** để lấy lại danh sách từ nhà cung cấp. Model đang dùng mà nhà cung cấp không còn liệt kê thì hiện nhãn "Không còn trong danh sách", không tự tắt hay xóa.
- **Bảng model:** tên hiển thị, mã model, bật/tắt, "Kiểm tra model", sửa tên, xóa. Chế độ Công ty có thêm cột giá hiện tại (`In 4.000 ₫ · Out 16.000 ₫` hoặc `10.000 ₫ / 1M token`) hoặc "Chưa có giá".
- Chế độ Công ty: model chưa có giá Credit thì **không dùng được với gói Credit**. Phải hiện cảnh báo này ngay tại dòng model, kèm nút "Đặt giá".
- **Model tạo ảnh** có thêm kích thước ảnh. "Kiểm tra model" hiện ảnh thử, và phải hỏi trước vì có tính phí.
- **Giới hạn** (đóng sẵn): số yêu cầu đồng thời, yêu cầu/phút, token/phút.

Chưa có nhà cung cấp nào thì nút "Viết bài" dẫn về màn này. Với khách cá nhân, hiện "Liên hệ quản trị viên" hoặc "Thêm API key riêng".

### 7.12 Bảng giá (quản trị, chỉ ở chế độ Công ty)

Trang có hai thẻ. **Giá Credit** (mặc định) liệt kê mọi model, mỗi model một giá: số Credit cho 1 triệu token hoặc cho 1 ảnh. **Giá vốn AI** là giá tiền trả nhà cung cấp, chỉ để báo cáo chi phí, theo mô tả bên dưới. Khách cá nhân thấy giá Credit của model được dùng, không thấy giá vốn. Form thêm API key riêng của khách không có phần giá.

- Giá theo phiên bản: **không sửa**, chỉ thêm phiên bản mới có ngày hiệu lực.
- Cột: model, nhà cung cấp, hiệu lực từ, cách tính, giá In, giá Out hoặc giá chung, nguồn công bố. Cần phân biệt giá đang áp dụng, giá sắp áp dụng và giá cũ **[MỚI]**.
- Lọc theo mã model, nhà cung cấp. Nút "Thêm phiên bản giá", "Tạo bản mới" từ bản có sẵn, xóa, xóa nhiều.
- Form: nhà cung cấp, model, cách tính giá, đơn vị tiền (₫ mặc định, hoặc USD), hiệu lực từ, URL nguồn (tùy chọn).
- **Cách tính giá**, chọn một trong hai. Chỉ hiện ô nhập của cách đang chọn:

| Cách | Ô nhập | Cách tính |
|---|---|---|
| Giá In / Out riêng | Giá In, Giá Out, trên 1 triệu token | Token In × giá In + token Out × giá Out |
| Một giá chung | Giá, trên 1 triệu token | (Token In + token Out) × giá |

Model tạo ảnh chỉ có một ô **Giá mỗi ảnh** **[MỚI]**, không có hai lựa chọn trên.

- Dưới ô nhập có ví dụ tự tính: "Bài dùng 6.000 token In và 4.000 token Out tốn khoảng 88 ₫."
- Mở được form này ngay từ dòng model ở màn Nhà cung cấp API.

### 7.13 Worker (quản trị; màn tách từ Tổng quan cũ)

- Worker viết và worker giao: số tiến trình, số luồng, số việc đang chạy, tín hiệu gần nhất. Cảnh báo lớn khi không còn worker nào.
- Hàng đợi theo nhà cung cấp AI: đang chạy, đang chờ.
- Bài chờ phục hồi, lịch đã quá giờ.

### 7.14 Cài đặt (quản trị)

Chế độ Chủ website chia Cơ bản và Nâng cao như mục 3, không có tab Từ khóa.

Mỗi lần lưu ở bất kỳ tab nào phải nhập lại mật khẩu qua hộp "Xác nhận bảo mật". Nhập sai thì báo lỗi ngay trong hộp, không mất nội dung đã sửa.

| Tab | Trường |
|---|---|
| **Vận hành** | Tỷ giá USD sang VND (chỉ chế độ Công ty) · Số luồng viết, số luồng giao, số lần thử viết, số lần báo lỗi, khoảng chờ gửi lại, chu kỳ kiểm tra hàng đợi · Thời gian chờ: AI ngừng phản hồi, lập dàn ý, chỉnh SEO, giao bài · Nghiên cứu: bật/tắt, thời gian chờ, số kết quả |
| **Lưu trữ dữ liệu** | Số ngày lưu bài viết, số ngày lưu lịch sử giao (0 là không tự xóa), chu kỳ dọn. Rút ngắn thời gian phải xác nhận vì xóa vĩnh viễn |
| **Email / SMTP** | Máy chủ, cổng, kiểu bảo mật, email gửi, tên đăng nhập, mật khẩu. Nút "Kiểm tra kết nối" |
| **Thông báo** | Cảnh báo hệ thống: bật/tắt, email nhận, nút "Gửi thử". Nhắc khách về gói (chỉ chế độ Công ty): bật/tắt, số ngày trước khi hết hạn, phần trăm còn lại. Bảng email gần đây với trạng thái gửi |
| **Từ khóa** | Bật/tắt, nguồn Miễn phí hoặc Pro, API key, hạn mức theo ngày và tháng, thời gian dùng lại kết quả, trần chi phí AI mỗi lượt |

Hai tab đầu có nút "Điền mặc định".

### 7.15 Gói & API key (khách cá nhân)

- **Gói:** tên gói, số bài hoặc Credit, số ảnh, đã dùng, đang giữ, còn lại, số ngày còn lại, ngày hết hạn hoặc ngày tự gia hạn, gói tiếp theo nếu đã gia hạn, model được dùng. Khách không tự bật, tắt tự gia hạn được. Khách đã mua thêm Credit thì thấy riêng số dư này.
- **Credit đã mua thêm:** ngày, số Credit, số tiền. Không hiện ghi chú và người nhập của công ty.
- **Lịch sử sử dụng:** bài, ngày, số bài hoặc Credit đã trừ **[MỚI]**.
- **API key riêng:** lưu được nhiều key **[MỚI]**, form gồm tên nhà cung cấp, Base URL, API key như mục 7.11, rồi chọn model viết bài hoặc model tạo ảnh. Đặt một key mặc định cho mỗi loại. Thêm, thay, xóa. Key không hiện lại sau khi lưu. Ghi rõ: dùng key riêng không trừ hạn mức; thay hoặc xóa key thì phải cấp quyền lại cho widget.

### 7.16 Tài khoản (mọi vai trò)

- Tên hiển thị, tên đăng nhập (chỉ đọc).
- **Email nhận OTP:** trạng thái xác minh. Đổi email cần mã từ email mới và cả email cũ.
- **Mật khẩu:** mật khẩu hiện tại, mật khẩu mới, nhập lại mật khẩu mới **[MỚI]**. Đổi xong sẽ đăng xuất các thiết bị khác.
- **Thiết bị tin cậy:** tên thiết bị, lần dùng gần nhất, hạn tin cậy, "Thiết bị này". Xóa một hoặc tất cả.

### 7.17 Cửa sổ "Viết bài AI" trên website khách

Cửa sổ này mở bên trong trang quản trị của **website khác**. Nó cần trung tính, gọn và tự đứng được trên mọi nền.

**Màn 1. Yêu cầu**
- Số bài hoặc Credit còn lại. "Dùng key riêng" và chọn nguồn key (Key trên website, Key đã lưu trong CRM).
- Ngôn ngữ bản gốc và các ngôn ngữ sẽ dịch (chỉ hiển thị).
- Model, từ khóa, giọng văn, phong cách, độ dài, hướng dẫn thêm, dùng dữ liệu tìm kiếm web, tạo ảnh **[MỚI]** (chỉ hiện khi đã cài API tạo ảnh). Nút "Viết ngay".
- "Dùng Credit mua thêm": chỉ hiện khi Credit của gói không đủ cho bài và khách còn Credit mua thêm.

**Màn 2. Đang viết**
- Bước hiện tại trong 5 bước (6 bước nếu tạo ảnh), thời gian đã chờ. Không có phần trăm chính xác.
- Nút "Thu nhỏ" và "Dừng chờ" **[MỚI]**: bài vẫn được viết và lưu trong CRM.

**Màn 3. Xem trước**
- Bài viết kèm ảnh nếu có, thông tin SEO, điểm SEO.
- "Dịch sang các ngôn ngữ khác": tab từng ngôn ngữ, tiến độ "Đã dịch 1/2", thử lại bản lỗi.
- "Áp dụng": điền vào form của website. Nếu form đã có nội dung thì hỏi trước khi ghi đè.

**Trạng thái lỗi:** hết hạn mức, mất kết nối, website chưa cấu hình xong, lỗi viết.

---

## 8. Dữ liệu mẫu

Dùng thống nhất ở mọi màn hình để bản thiết kế đọc như thật. Tất cả là dữ liệu giả.

**Khách hàng**

| Tên | Gói | Trong gói | Website |
|---|---|---|---|
| Nội thất Mộc An | 200.000 Credit · 30 ngày | Dùng 128.450 · giữ 3.000 · còn 68.550 | mocan.example |
| Nha khoa Sen Việt | 300 bài · 30 ngày | Dùng 186 · giữ 4 · còn 110 | nhakhoasen.example, sendental.example |
| Cà phê Đồi Gió | Key riêng | Không theo dõi | doigio.example |

**Bài viết**

| Từ khóa | Website | Viết | Giao | Ghi chú |
|---|---|---|---|---|
| cách chọn bàn ăn gỗ sồi | mocan.example | Đã viết | Đã giao | ID bài 1482 · 412 ₫ · SEO 86/100 |
| niềng răng trong suốt giá bao nhiêu | nhakhoasen.example | Đã viết | Lỗi giao | Website trả về HTTP 500, đã gửi 4 lần |
| tủ bếp gỗ óc chó có bền không | mocan.example | Đang viết nội dung | Chưa gửi | Đã chạy 1 phút 42 giây |
| cách pha cà phê phin ngon | doigio.example | Đã viết | Chưa gửi | Có bản dịch English, 日本語 |
| trám răng thẩm mỹ bao lâu | nhakhoasen.example | Chờ đến lịch | Chưa gửi | Hẹn 16/12/2026 09:00 |
| so sánh sofa da và sofa vải | mocan.example | Lỗi viết | Chưa gửi | AI ngừng phản hồi sau 3 lần thử |

Cần có trường hợp dữ liệu dài: từ khóa 120 ký tự, tên website dài, bài có 5 ngôn ngữ, danh sách 0 dòng và danh sách hơn 1.000 bài.

---

## 9. Lệnh thiết kế theo từng đợt

Gửi lần lượt. Duyệt xong đợt trước rồi mới sang đợt sau.

### Đợt 1. Hệ thống thiết kế

> Đọc toàn bộ brief. Theo đúng hướng thiết kế tôi gửi kèm, không đề xuất hướng khác, dựng hệ thống thiết kế: màu theo biến, chữ, khoảng cách, bo góc, nút, ô nhập, và toàn bộ thành phần ở mục 6 với đủ trạng thái. Nhãn trạng thái lấy đúng mục 5. Dựng khung trang và menu cho: chế độ Chủ website, quản trị ở chế độ Công ty, khách cá nhân. Chỉ làm bản máy tính 1440px.

### Đợt 2. Luồng chính: viết và gửi bài

> Thiết kế đầy đủ 7.4 Danh sách bài (cả hai cách xem), 7.5 Form viết bài (viết ngay và lên lịch, công tắc tự gửi bật, tắt và bị khóa, ô tạo ảnh ẩn, tắt, bật và bị khóa, 3 nguồn thanh toán, các tình huống lỗi), 7.6 Chi tiết bài (4 tab và mọi tình trạng trong bảng hành động), hộp thoại Viết lại. Nối thành luồng bấm được: tạo bài → đang viết → đọc bài → gửi → đã giao.

### Đợt 3. Theo dõi

> Thiết kế 7.2 Tổng quan, 7.3 Lịch (tháng và ngày), 7.7 Giao bài, 7.13 Worker. Với Tổng quan, vẽ hai trường hợp: có nhiều lỗi cần xử lý và mọi thứ bình thường.

### Đợt 4. Khách hàng và website

> Thiết kế 7.9 Khách hàng (danh sách, chi tiết, form với 3 cách dùng, đăng ký gói, Gói dịch vụ, Đối soát Credit) và 7.10 Website (danh sách, chi tiết với danh sách việc cần làm, các hộp thoại cấp token và khóa, hướng dẫn tích hợp). Vẽ website mới tạo chưa cấu hình gì và website đã sẵn sàng.

### Đợt 5. AI và từ khóa

> Thiết kế 7.8 Từ khóa (form, đang chạy, kết quả, đề xuất của AI), 7.11 Nhà cung cấp API (thêm mới, kiểm tra lỗi, chọn model viết bài và model tạo ảnh, chi tiết), 7.12 Bảng giá.

### Đợt 6. Chủ website và khách cá nhân

> Thiết kế trọn bộ cho chế độ Chủ website ở khung 1440px: Thống kê, Bài viết, form viết bài rút gọn, Lịch, Website, Nhà cung cấp API, Cài đặt. Vẽ luồng người mới: cấu hình email → thêm nhà cung cấp API → thêm website → viết bài đầu tiên. Không được xuất hiện chữ "khách hàng", "gói", "hạn mức", "Credit", "giá" hay "chi phí". Sau đó làm bản khách cá nhân từ cùng các màn này, thêm thẻ số dư và 7.15 Gói & API key.

### Đợt 7. Đăng nhập, cài đặt, widget

> Thiết kế 7.1 Đăng nhập, 7.14 Cài đặt, 7.16 Tài khoản và 7.17 cửa sổ Viết bài AI. Đặt cửa sổ này trên nền một trang quản trị website bất kỳ để kiểm tra nó đứng độc lập được.

### Đợt 8. Rà soát

> Đối chiếu toàn bộ thiết kế với brief. Liệt kê chức năng hoặc trạng thái còn thiếu, nhãn sai so với mục 5, chữ dưới 13px, tương phản dưới 4,5:1, và thông tin bị mất khi cửa sổ hẹp lại ở 1280px. Sau đó sửa.
