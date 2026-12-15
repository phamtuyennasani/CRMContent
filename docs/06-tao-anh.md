# Tạo ảnh cho bài viết

Khi viết bài, người dùng tích **"Tạo ảnh cho bài viết"**. Hệ thống tạo 3 ảnh: 1 ảnh đại diện và 2 ảnh chèn trong bài. Đây là chức năng mới, bản cũ không có.

**Tính năng chỉ xuất hiện khi đã cài API tạo ảnh** (mục 8).

## 1. Nhà cung cấp tạo ảnh

Dùng chung danh sách nhà cung cấp OpenAI Compatible và chung form: tên, Base URL, key. Mỗi nhà cung cấp có hai nhóm model:

| Nhóm | Dùng để | API được gọi |
|---|---|---|
| Model viết bài | Dàn ý, viết, dịch, sửa SEO | `POST {base_url}/chat/completions` |
| Model tạo ảnh | Tạo ảnh | `POST {base_url}/images/generations` |

- Một nhà cung cấp có thể chỉ có model viết, chỉ có model ảnh, hoặc cả hai. Không phải nhập key hai lần.
- Model vẫn lấy từ `/models`. API này không cho biết model nào tạo được ảnh, nên người dùng chọn model vào đúng nhóm.
- Mỗi model ảnh có thêm **kích thước** (ví dụ `1536x1024`), để trống thì nhà cung cấp tự chọn. Mỗi model hỗ trợ kích thước khác nhau.
- "Kiểm tra model" với model ảnh sẽ **tạo một ảnh thật và có tính phí**, phải hỏi trước khi chạy.
- Nơi nào chỉ tạo ảnh qua `/chat/completions` thì chưa hỗ trợ ở bản đầu.

Gửi yêu cầu chỉ gồm `model`, `prompt`, `n: 1` và `size` nếu có. Kết quả nhận cả hai dạng `b64_json` và `url`.

## 2. Quy trình

| Bước | Việc làm khi có tạo ảnh |
|---|---|
| Dàn ý | Cùng lần gọi AI đó, sinh thêm 3 mô tả ảnh (prompt), chữ thay thế (alt) và vị trí. Không thêm lần gọi AI |
| Viết bài, sửa SEO | Như cũ. AI viết bài không được tự chèn ảnh |
| **Tạo ảnh** (`images`, mới) | Gọi API ảnh 3 lần, lưu file |
| Hoàn tất | Lưu bài. Mỗi lần xuất bài (webhook, API, xem trước), hệ thống chèn 2 ảnh trong bài và gắn ảnh đại diện từ các ảnh đang có, nên sửa alt, bỏ hay tạo lại ảnh không phải sửa nội dung bài |

**Tạo ảnh sau khi bài đã viết xong**, để bài lỗi không tốn tiền ảnh.

**Chèn ảnh do hệ thống làm, không nhờ AI:**

1. Tìm H2 khớp với phần mà dàn ý đã chọn. Chèn sau đoạn văn đầu tiên của phần đó.
2. Nếu H2 đã bị đổi khi viết: lấy H2 ở cùng thứ tự. Không có thì chèn vào khoảng 1/3 và 2/3 bài.
3. Không chèn vào trong bảng, danh sách, trích dẫn. Hai ảnh không nằm cùng một phần nếu bài có từ hai phần trở lên.

Mã chèn vào bài:

```html
<figure><img src="https://crm.example.com/media/<id>.webp" alt="..." width="1536" height="1024" loading="lazy"></figure>
```

Bộ lọc HTML chỉ giữ ảnh có địa chỉ thuộc `/media/` của CRM. Ảnh do AI tự viết vào bài vẫn bị loại. Widget có bộ lọc riêng, cũng phải sửa theo cùng quy tắc.

## 3. Prompt

### 3.1 Thêm vào prompt lập dàn ý

Chỉ thêm đoạn này khi có tạo ảnh:

```text
Trả thêm trường images gồm đúng 3 ảnh minh họa cho bài: cover (ảnh đại diện) và inline (mảng đúng 2 ảnh trong bài).

Mỗi ảnh có prompt và alt. Mỗi ảnh trong inline có thêm sectionIndex: số thứ tự của phần trong sections, bắt đầu từ 1.

Chọn nội dung ảnh:
- cover thể hiện chủ đề chính và nhu cầu của người đọc chỉ trong một cảnh, nhận ra được khi thu nhỏ.
- Mỗi ảnh inline minh họa một ý cụ thể của đúng phần đó: một vật, thao tác, bước làm hoặc tình huống mà người đọc dễ hiểu hơn khi nhìn thấy. Chọn hai phần khác nhau và cách xa nhau. Bỏ qua phần mở bài, kết luận, hỏi đáp hoặc phần chỉ có số liệu.
- Ba ảnh là ba cảnh khác nhau, không lặp bố cục hoặc chủ thể chính.

Viết prompt:
- Bằng tiếng Anh, 40 đến 90 từ, là một đoạn mô tả liền mạch. Nêu lần lượt: chủ thể, hành động hoặc trạng thái, bối cảnh, bố cục và góc nhìn, ánh sáng, màu sắc, phong cách.
- Mô tả những gì nhìn thấy được, không dùng khái niệm trừu tượng như "thành công" hay "chất lượng cao".
- Cả 3 prompt dùng cùng phong cách, tông màu và ánh sáng để các ảnh trông cùng một bộ. Chọn phong cách hợp với chủ đề và giọng văn; mặc định là ảnh chụp thực tế tự nhiên.
- Khi có con người hoặc địa điểm, bối cảnh phải phù hợp với người đọc của bài.
- Bố cục ngang, chủ thể chính ở giữa, chừa khoảng trống quanh mép.

Không đưa vào prompt:
- Chữ, số, biểu đồ có nhãn, giao diện phần mềm, logo, nhãn hiệu, hình mờ. Ảnh AI thường viết sai chữ.
- Người thật có tên, nhân vật có bản quyền, tên nghệ sĩ để bắt chước phong cách.
- Hình trước/sau điều trị, kết quả cam kết, giấy chứng nhận, hoặc cảnh khiến người đọc tưởng là ảnh chụp sản phẩm, cửa hàng, nhân viên hay khách hàng thật.
- Dữ kiện không có trong dàn ý.

Viết alt: bằng ngôn ngữ của bài, dưới 125 ký tự, mô tả đúng cảnh trong ảnh. Chỉ dùng từ khóa chính nếu thật sự tự nhiên. Không bắt đầu bằng "Ảnh" hoặc "Hình ảnh".
```

Cấu trúc trả về:

```json
{
  "images": {
    "cover": { "prompt": "...", "alt": "..." },
    "inline": [
      { "sectionIndex": 2, "prompt": "...", "alt": "..." },
      { "sectionIndex": 4, "prompt": "...", "alt": "..." }
    ]
  }
}
```

### 3.2 Thêm vào prompt viết bài

```text
Hệ thống sẽ tự chèn ảnh sau khi bài hoàn tất. Không viết thẻ img hoặc figure, không để chỗ trống cho ảnh, không viết các câu như "xem hình bên dưới". Giữ đúng thứ tự các phần H2 của dàn ý.
```

### 3.3 Hoàn thiện trước khi gọi API ảnh

Hệ thống nối thêm câu cố định vào cuối mỗi prompt, vì nhiều API ảnh không có trường loại trừ riêng:

```text
Horizontal composition. No text, letters, numbers, logos or watermarks anywhere in the image.
```

### 3.4 Khi AI trả thiếu hoặc sai

- `sectionIndex` sai hoặc trùng: hệ thống tự chọn phần khác.
- Thiếu prompt, hoặc dàn ý hỏng: dùng prompt mẫu ghép từ tiêu đề bài và tên phần. Không hủy bài vì thiếu prompt ảnh.
- Giới hạn đầu ra của bước dàn ý tăng từ 2.048 lên 3.072 token để đủ chỗ cho 3 prompt.

## 4. Lỗi tạo ảnh

- Mỗi ảnh thử tối đa 3 lần khi lỗi mạng, quá tải hoặc hết giờ. Thời gian chờ mỗi lần 180 giây.
- Nhà cung cấp từ chối vì chính sách nội dung: không thử lại, ghi rõ lý do.
- **Ảnh lỗi không làm hỏng bài.** Bài vẫn thành "Đã viết", kèm nhãn "Thiếu 1 ảnh" và nút "Tạo lại ảnh".
- Bài có bật tự gửi vẫn được gửi đúng giờ, không kèm ảnh lỗi.

## 5. Sau khi có ảnh

Trong chi tiết bài, với từng ảnh: xem prompt, sửa prompt rồi tạo lại, sửa alt, bỏ khỏi bài. Ảnh cũ được giữ cho tới khi ảnh mới tạo xong. Bài đã gửi thì phải bấm "Gửi lại" để website nhận ảnh mới.

- **Viết lại bài:** chọn "Dùng lại ảnh cũ" (mặc định) hoặc "Tạo ảnh mới".
- **Bản dịch:** dùng lại ảnh của bản gốc, chỉ dịch alt. Không tốn thêm tiền ảnh.

## 6. Lưu và gửi ảnh

- File lưu trên đĩa ở `MEDIA_DIR`, chuyển sang WebP, rộng tối đa 1.600px, xóa thông tin ẩn. Database chỉ lưu đường dẫn.
- CRM và worker phải cùng đọc được thư mục này, tức là chạy cùng máy hoặc dùng chung ổ đĩa. Sao lưu phải gồm cả thư mục này.
- Ảnh phát công khai tại `{PUBLIC_URL}/media/<id>.webp`.
- Ảnh tải về từ `url` của nhà cung cấp: chỉ nhận HTTPS công khai, tối đa 20 MB, phải mở được như ảnh thật trước khi lưu.

**Webhook và API `/v1`:** bài có ảnh thì có thêm trường `Image`, và `Content` có 2 thẻ `figure`. Bài không tạo ảnh giữ nguyên như cũ.

```json
{ "Title": "...", "Content": "...", "Image": { "Url": "https://crm.example.com/media/<id>.webp", "Alt": "..." } }
```

- Website muốn nhận ảnh đại diện phải sửa mã nhận webhook để đọc `Image`. Nếu website lọc thẻ `img` khi lưu bài thì cũng phải cho phép.
- Nên để website tải ảnh về máy chủ của mình. Nếu website dùng thẳng link CRM, tắt CRM là mất ảnh.
- Vì vậy CRM **không tự xóa file ảnh đã gửi đi**, kể cả khi xóa bài.
- `/v1` và widget nhận thêm hai trường tùy chọn: `generate_images` và `image_model`. Không gửi thì không tạo ảnh.

## 7. Key, hạn mức và giá

| Trường hợp | Dùng model ảnh của | Tính phí |
|---|---|---|
| Chế độ `single` | Nhà cung cấp admin đã thêm | Không tính |
| Công ty, gói theo số bài | Công ty | Vẫn trừ 1 bài, không trừ thêm cho ảnh |
| Công ty, gói Credit | Công ty | Giữ trước thêm 3 × giá mỗi ảnh, chỉ trừ số ảnh tạo được |
| Công ty, gói Không giới hạn | Công ty | Không trừ, vẫn ghi chi phí |
| Khách viết bằng key riêng | Khách, phải thêm model ảnh riêng | Không tính |

- Bài viết bằng key riêng thì ảnh cũng dùng key riêng. Không trộn key của khách với key của công ty.
- **Mỗi khách hàng có công tắc "Cho phép tạo ảnh"**, mặc định bật. Công ty tắt được với khách mà họ không muốn cho dùng, vì gói theo số bài không trừ thêm cho ảnh. Công tắc chỉ áp dụng cho model ảnh của công ty.
- **Giá model ảnh nhập theo mỗi ảnh**, ₫ hoặc USD. Gói Credit bắt buộc model ảnh có giá.
- **Tạo lại ảnh:** gói Credit trừ thêm theo giá mỗi ảnh. Gói theo số bài không trừ thêm nhưng tối đa 3 lần cho mỗi ảnh.

## 8. Chỉ có khi đã cài API tạo ảnh

Tính năng này **tùy chọn**. Chưa có model ảnh nào đang bật thì CRM chạy như không có tính năng tạo ảnh:

- Ẩn ô "Tạo ảnh cho bài viết" ở form viết bài và widget. Không hiện ô bị khóa hay lời nhắc mua thêm.
- Ẩn công tắc "Cho phép tạo ảnh" ở khách hàng và phần giá mỗi ảnh.
- Dàn ý không sinh prompt ảnh, prompt viết bài giữ như cũ, không tốn thêm token.
- Chỉ còn nhóm "Model tạo ảnh" trống ở màn Nhà cung cấp API, là nơi để cài.

Cài xong và bật ít nhất một model ảnh thì ô tích tự hiện ra, không phải sửa env.

**Xét theo nguồn key của bài đang viết:**

| Bài viết bằng | Ô "Tạo ảnh" hiện khi |
|---|---|
| Key của hệ thống (`single`, hoặc hạn mức công ty cấp) | Admin đã cài model ảnh, và khách được cho phép (chế độ `company`) |
| Key riêng của khách | Chính khách đó đã cài model ảnh riêng |

**Đã cài nhưng chưa dùng được:** gói Credit mà model ảnh chưa có giá thì hiện ô bị khóa, ghi "Model ảnh chưa có giá". Không đủ Credit cho cả bài và ảnh thì gợi ý bỏ tạo ảnh hoặc đổi model.

**Gỡ API ảnh sau khi đã dùng:**

- Bài cũ vẫn giữ ảnh, chỉ ẩn nút tạo lại.
- Bài đã lên lịch có tạo ảnh vẫn được viết, không có ảnh, kèm ghi chú lý do.
- API `/v1` gửi `generate_images: true` khi chưa cài thì trả lỗi 422 `image_not_configured`, không âm thầm bỏ qua.

Với bài hẹn "Đăng đúng giờ", hệ thống bắt đầu viết sớm 20 phút thay vì 15 phút để kịp tạo ảnh.
