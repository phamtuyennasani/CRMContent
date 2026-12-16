# Tạo ảnh cho bài viết

Khi viết bài, người dùng chọn ảnh ở mục **"Tạo ảnh cho bài viết"**: tích **Ảnh đại diện** (1 ảnh) và/hoặc **Ảnh trong nội dung** kèm số ảnh (1–5). Phải chọn ít nhất 1 ảnh; đã tích ảnh trong nội dung thì tối thiểu 1 ảnh. Bài tạo qua API không gửi `image_cover`, `inline_images` thì giữ mặc định 1 ảnh đại diện và 2 ảnh trong bài. Credit giữ trước tính theo đúng số ảnh. Phần dưới mô tả trường hợp mặc định.

**Tính năng chỉ xuất hiện khi đã cài API tạo ảnh** (mục 8).

## 1. Nhà cung cấp tạo ảnh

Trong **Nhà cung cấp API**, mở **API tạo ảnh** → **Kết nối API tạo ảnh**. Nhập tên nhà cung cấp, Base URL và API key, bấm **Kết nối** rồi chọn model tạo ảnh. API viết bài và API tạo ảnh dùng hai kết nối tương thích OpenAI độc lập.

| Nhóm | Dùng để | API được gọi |
|---|---|---|
| Model viết bài | Dàn ý, viết, dịch, sửa SEO | `POST {base_url}/chat/completions` |
| Model tạo ảnh | Tạo ảnh | `POST {base_url}/images/generations` |

- Hai kết nối có thể trùng tên. **Cập nhật API tạo ảnh** chỉ đổi cấu hình ảnh. Nếu giữ Base URL, có thể để trống key để giữ key cũ. Khi đổi Base URL, nhập key cho địa chỉ mới.
- Nếu có nhiều lựa chọn, chọn **Model tạo ảnh mặc định** rồi bấm **Lưu mặc định**. Khi viết bài, bạn có thể chọn model ảnh khác.
- Model vẫn lấy từ `/models`. API này không cho biết model nào tạo được ảnh, nên người dùng chọn model vào đúng nhóm.
- **Kích thước ảnh yêu cầu từ API** mặc định là `1024x576` khi để trống. Nếu model có yêu cầu riêng, nhập kích thước mà model hỗ trợ. Ảnh CRM lưu cho bài viết luôn theo khung ngang 16:9, tối đa 1024 × 576 px.
- "Kiểm tra model" với model ảnh sẽ **tạo một ảnh thật và có tính phí**, phải hỏi trước khi chạy.
- Nơi nào chỉ tạo ảnh qua `/chat/completions` thì chưa hỗ trợ ở bản đầu.

CRM gửi `model`, `prompt`, `n: 1` và `size`. Khi nhà cung cấp từ chối kích thước mặc định bằng mã 400 hoặc 422 kèm lỗi kích thước, CRM gửi lại một lần không kèm `size`. CRM giữ nguyên kích thước do người dùng nhập. Kết quả nhận cả hai dạng `b64_json` và `url`.

## 2. Quy trình

| Bước | Việc làm khi có tạo ảnh |
|---|---|
| Dàn ý | Cùng lần gọi AI đó, tạo mô tả và văn bản thay thế cho 3 ảnh, chọn vị trí và viết chú thích cho 2 ảnh trong bài |
| Viết bài, sửa SEO | Bước viết nhận số phần, mô tả và chú thích của hai ảnh trong bài. CRM tự chèn ảnh và chú thích khi xuất bài |
| **Tạo ảnh** (`images`, mới) | Gọi API ảnh 3 lần, lưu file |
| Hoàn tất | Lưu bài. Mỗi lần xuất bài (webhook, API, xem trước), hệ thống chèn 2 ảnh trong bài và gắn ảnh đại diện từ các ảnh đang có, nên sửa alt, bỏ hay tạo lại ảnh không phải sửa nội dung bài |

**Tạo ảnh sau khi bài đã viết xong**, để bài lỗi không tốn tiền ảnh.

**CRM chọn vị trí từ nội dung bài đã viết và sửa SEO** mỗi khi xem trước hoặc xuất bài qua API hay webhook.

1. Chỉ xét đoạn văn `p` có nội dung ở cấp ngoài cùng. Bỏ qua đoạn trước H2 đầu tiên, mục hỏi đáp, kết luận, lời kêu gọi hành động và lời dẫn kết thúc bằng dấu hai chấm ngay trước bảng hoặc danh sách. Không đặt ảnh bên trong bảng, danh sách hay trích dẫn.
2. Đối chiếu mô tả ảnh, tiêu đề và mục tiêu của phần trong dàn ý với H2, tiêu đề phụ và nội dung từng đoạn. Ưu tiên cụm từ khớp trực tiếp và đoạn mô tả rõ cảnh trong ảnh. Chèn ngay sau đoạn đã chọn.
3. Khi thiếu căn cứ, ưu tiên phần cùng thứ tự trong dàn ý. Nếu bài không có H2 và thiếu dấu hiệu về nội dung, phân bố ảnh gần một phần ba và hai phần ba số đoạn hợp lệ.
4. Ưu tiên hai phần riêng. Khi hai ảnh cùng phù hợp với một phần, dành phần đó cho ảnh khó chuyển sang vị trí khác hơn. Mỗi đoạn chỉ nhận tối đa một ảnh. Ảnh đại diện vẫn nằm riêng trong trường `Image`.
5. Tab **Biên tập** hiển thị số phần theo bài hiện tại. CRM giữ nguyên chỉ mục dàn ý và HTML gốc trong cơ sở dữ liệu.

Mỗi ảnh chèn trong nội dung có một chú thích ngay dưới ảnh.

```html
<figure>
  <img src="https://crm.example.com/media/thay-day-dan-guitar-0ac149d9234b.webp" alt="Người chơi thay dây đàn guitar" width="1024" height="576" loading="lazy">
  <figcaption>Kiểm tra chốt giữ dây trước khi lên dây đàn.</figcaption>
</figure>
```

CRM và widget giữ thẻ `figcaption` khi hiển thị bài, chỉ giữ ảnh có địa chỉ thuộc `/media/` của CRM. CRM bỏ cả ảnh lẫn chú thích do AI tự chèn vào HTML của bản nháp. Website nhận bài cần cho phép các thẻ `figure`, `img` và `figcaption` khi lọc HTML.

## 3. Prompt

### 3.1 Chọn cảnh từ nội dung bài

Khi bật tạo ảnh, CRM thêm `outlineImagePrompt` trong [prompts.ts](../packages/core/src/writing/prompts.ts) vào yêu cầu lập dàn ý. AI chọn ba cảnh có thể chụp trong đời thực, bám chủ đề, ý định tìm kiếm và độc giả của bài.

- Ảnh đại diện giúp người đọc nhận ra chủ đề ngay cả khi thu nhỏ.
- Hai ảnh trong bài minh họa chi tiết, thao tác hoặc tình huống ở đúng phần đã chọn. AI đối chiếu tiêu đề và mục đích của từng phần, chọn hai phần cách xa nhau và thay đổi góc máy để tránh lặp cảnh.
- Mỗi prompt là một đoạn tiếng Anh 40–90 từ, đủ nghĩa khi gửi riêng cho API ảnh, lần lượt nêu việc đang diễn ra, địa điểm, vị trí người chụp và nguồn sáng. Yêu cầu kèm một ví dụ mẫu để AI học cách tả.
- Ảnh phải giống ảnh người có mặt ở đó tiện tay chụp bằng điện thoại. Chọn lúc việc đang làm dở, vừa xong hoặc vừa gặp vướng mắc để người đọc thấy tình huống của mình.
- Đặt cảnh ở đúng nơi nội dung nói tới và ghi rõ quốc gia hoặc thành phố. Bài du lịch, du học hay ẩm thực nước ngoài dùng cảnh tại nước đó, ảnh trong bài theo địa điểm của từng phần. Khi nội dung không gắn với nơi nào, dùng thị trường từ phân tích từ khóa, không có thì theo ngôn ngữ của bài (tiếng Việt là Việt Nam). Thiếu địa điểm, model thường vẽ người và nhà cửa không hợp với bài.
- Chỉ thêm người khi cần để giải thích thao tác. Ưu tiên bàn tay, lưng hoặc một phần người. Cả bài nhiều nhất một ảnh thấy rõ mặt.
- Mỗi cảnh có một hoặc hai chi tiết không hoàn hảo, có nguyên nhân ngay trong cảnh. Không làm mọi bề mặt đều cũ hoặc trầy. Không thêm chậu cây, cốc cà phê, laptop để lấp chỗ trống.
- Dùng nguồn sáng có thật ở nơi chụp và đổi giữa các ảnh. Chỉ dùng nắng bình minh, hoàng hôn khi nội dung nói về thời điểm đó. Tránh ánh sáng dịu đều và nền xóa mờ.
- Giấy tờ, hồ sơ, thẻ và màn hình được xuất hiện khi chủ đề cần, nhưng không để lộ thông tin cá nhân. Che theo cách tự nhiên như bàn tay đặt lên, gập lại, để trong bìa, cắt khỏi khung hoặc chụp nghiêng. Không che bằng vệt nhòe hoặc ô xám vì ảnh sẽ lộ là ảnh dựng.
- Bố cục ngang 16:9 với thao tác chính ở dải giữa theo chiều dọc. Chừa khoảng phía trên và dưới để hạn chế mất chi tiết nếu nhà cung cấp trả về ảnh vuông. Theo chiều ngang, chủ thể có thể lệch sang một bên.
- Tránh logo, hình mờ, hoạt hình và đồ họa 3D. Không dựng cảnh có thể bị hiểu là bằng chứng về khách hàng, cơ sở hay kết quả điều trị thực tế.
- Viết `alt` dưới 125 ký tự bằng ngôn ngữ của bài, mô tả đúng cảnh, tránh nhồi từ khóa.
- Với mỗi ảnh trong bài, `subject` là cụm 3–7 từ mô tả cảnh để CRM đặt tên tệp. AI trả trường này ngay trong lần lập dàn ý.
- Mỗi ảnh trong bài có thêm `caption`. AI viết một câu ngắn bằng ngôn ngữ của bài, tối đa 160 ký tự, giải thích chi tiết đáng chú ý trong ảnh và liên hệ với phần đang đọc. Tránh lặp lại tiêu đề hay văn bản thay thế.

AI trả về trường `images` trong dàn ý.

```json
{
  "images": {
    "cover": { "prompt": "...", "alt": "..." },
    "inline": [
      { "sectionIndex": 2, "prompt": "...", "subject": "Thay dây đàn guitar", "alt": "...", "caption": "..." },
      { "sectionIndex": 4, "prompt": "...", "subject": "Đàn guitar trong hộp có đệm", "alt": "...", "caption": "..." }
    ]
  }
}
```

### 3.2 Giữ ảnh khớp với phần được minh họa

Khi viết bài, `articleImagePrompt` dùng dữ liệu `ảnh_trong_bài` gồm `sectionIndex`, `alt` và `caption` của hai ảnh trong bài. AI giải thích tự nhiên thao tác, chi tiết hoặc tình huống liên quan trong một đoạn văn. Nội dung phải có nghĩa ngay cả khi ảnh không tải được. Tránh chép nguyên chú thích vào đoạn văn.

CRM lưu chú thích dạng văn bản trong `article_images.caption`. Khi bài thay đổi thứ tự các phần, chú thích luôn đi cùng ảnh. Bài cũ chưa có chú thích hoặc ảnh có chú thích rỗng dùng `alt` khi hiển thị và xuất bài. Ảnh đại diện nằm riêng trong `Image`.

### 3.3 Hoàn thiện trước khi gọi API ảnh

`normalizeImagePlans` nối `imagePromptSuffix` vào từng mô tả, kể cả mô tả dự phòng. Phần này yêu cầu ảnh ngang 16:9 như chụp bằng điện thoại thường: màu mộc, sáng tối không đều, nhiễu nhẹ ở vùng tối, hậu cảnh vẫn nhận ra được, người bình thường, hợp với địa điểm, không để ý máy ảnh, thông tin cá nhân được che tự nhiên. Tránh kiểu ảnh kho, ánh sáng studio, làm mịn da, tăng nét quá mức, chữ và logo.

Khi sửa phần này, không yêu cầu thêm chi tiết bề mặt, dấu vết sử dụng hoặc bố cục cân giữa. Model thường làm quá tay khiến ảnh dễ lộ là ảnh AI.

Thay đổi prompt chỉ áp dụng cho bài lập dàn ý sau khi cập nhật. Ảnh và prompt đã lưu giữ nguyên. Muốn có ảnh theo prompt mới cho bài cũ, viết lại bài và chọn "Tạo ảnh mới".

### 3.4 Khi AI trả thiếu hoặc sai

- Nếu `sectionIndex` sai hoặc trùng và có phần khác để chọn, CRM chọn lại phần, thay mô tả, `alt` và chú thích theo phần mới.
- Với prompt thiếu, ngắn hơn 8 từ hoặc trùng cảnh trước, CRM dùng tiêu đề bài và ý định tìm kiếm cho ảnh đại diện, tiêu đề và mục tiêu của phần cho hai ảnh trong bài. Ba góc chụp dự phòng lần lượt là toàn cảnh, cận cảnh và trung cảnh.
- Khi bật tạo ảnh, giới hạn đầu ra của bước dàn ý tăng từ 2.048 lên 3.072 token. CRM dùng chính lần lập dàn ý để soạn prompt ảnh.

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

- Ảnh mới được xoay theo EXIF rồi cắt theo vùng nổi bật để vừa khung 16:9, tối đa 1024 × 576 px. CRM giữ đúng tỷ lệ vật thể và không phóng to ảnh nhỏ. Ví dụ, ảnh 800 × 800 px cho ra ảnh 800 × 450 px.
- CRM lưu WebP ở `MEDIA_DIR` với chất lượng 80, loại bỏ thông tin ẩn và ghi kích thước thực tế vào cơ sở dữ liệu. Các ảnh đã lưu vẫn giữ nguyên tệp và đường dẫn.
- CRM và worker phải cùng đọc được thư mục này, tức là chạy cùng máy hoặc dùng chung ổ đĩa. Sao lưu phải gồm cả thư mục này.
- Ảnh đại diện lấy tên theo `Slug` của bài. Hai ảnh trong bài lấy tên theo `subject` của từng cảnh, dùng `alt` khi thiếu mô tả. CRM chuyển thành chữ thường không dấu, nối các từ bằng dấu gạch ngang, giới hạn phần mô tả ở 60 ký tự và thêm 12 ký tự từ mã ảnh để tránh trùng.
- Tên mới được cố định khi lưu tệp. CRM phát ảnh tại `{PUBLIC_URL}/media/<tên-ảnh>.webp` và dùng hai ký tự đầu của mã 12 ký tự để chia thư mục trong `MEDIA_DIR`. Ảnh cũ giữ nguyên URL và vị trí trên đĩa. Nút **Tải ảnh** và webhook vẫn đề xuất tên mô tả cho các ảnh cũ.
- Ảnh tải về từ `url` của nhà cung cấp: chỉ nhận HTTPS công khai, tối đa 20 MB, phải mở được như ảnh thật trước khi lưu.

Ảnh đại diện nằm trong `Image`. Các ảnh trong `Content` nằm ở thẻ `figure`, kèm chú thích. API `/v1` và widget chỉ nhận URL. Riêng webhook `article.ready` còn có mảng `Images` chứa dữ liệu tệp để website lưu tại chỗ.

### 6.1 Lưu ảnh từ webhook trên website

Ví dụ rút gọn bên dưới lược bớt các trường văn bản và dữ liệu Base64. Trên thực tế, `Base64` là chuỗi đầy đủ, không có tiền tố `data:`.

```json
[
  {
    "Title": "Cách chọn đàn guitar",
    "Content": "<p>...</p><figure><img src=\"https://crm.example.com/media/thay-day-dan-guitar-0ac149d9234b.webp\" alt=\"Thay dây đàn\"><figcaption>Kiểm tra chốt giữ dây.</figcaption></figure><p>...</p><figure><img src=\"https://crm.example.com/media/dan-guitar-trong-hop-co-dem-d03f97a2c506.webp\" alt=\"Đàn trong hộp\"><figcaption>Chọn hộp có đệm.</figcaption></figure>",
    "Image": { "Url": "https://crm.example.com/media/cach-chon-dan-guitar-11a02b97520d.webp", "Alt": "Đàn guitar" },
    "Images": [
      { "Slot": 0, "Role": "cover", "FileName": "cach-chon-dan-guitar-11a02b97520d.webp", "Url": "https://crm.example.com/media/cach-chon-dan-guitar-11a02b97520d.webp", "Alt": "Đàn guitar", "Caption": null, "Width": 1024, "Height": 576, "MimeType": "image/webp", "Base64": "UklGR..." },
      { "Slot": 1, "Role": "inline", "FileName": "thay-day-dan-guitar-0ac149d9234b.webp", "Url": "https://crm.example.com/media/thay-day-dan-guitar-0ac149d9234b.webp", "Alt": "Thay dây đàn", "Caption": "Kiểm tra chốt giữ dây.", "Width": 1024, "Height": 576, "MimeType": "image/webp", "Base64": "UklGR..." },
      { "Slot": 2, "Role": "inline", "FileName": "dan-guitar-trong-hop-co-dem-d03f97a2c506.webp", "Url": "https://crm.example.com/media/dan-guitar-trong-hop-co-dem-d03f97a2c506.webp", "Alt": "Đàn trong hộp", "Caption": "Chọn hộp có đệm.", "Width": 1024, "Height": 576, "MimeType": "image/webp", "Base64": "UklGR..." }
    ]
  }
]
```

- CRM chỉ gửi ảnh đã sẵn sàng theo thứ tự `Slot`. Ảnh đại diện có `Role=cover`, ảnh trong bài có `Role=inline`. Ảnh lỗi hoặc đã gỡ sẽ vắng mặt. Có thể thiếu một số slot. Bài không có ảnh giữ nguyên JSON cũ. Nếu một ảnh đã sẵn sàng bị mất tệp, worker báo lỗi và thử lại theo lịch giao bài.
- Kiểm tra chữ ký trên thân yêu cầu nguyên gốc và chống đăng trùng theo `X-Event-Id` trước khi xử lý. Mỗi ảnh chỉ cần lưu một lần. Dùng `Url` để đối chiếu với `Image.Url` hoặc `src` trong `Content`, kể cả khi các ảnh đã đổi thứ tự. Giữ nguyên `alt`, kích thước và `figcaption`.
- Tải [hàm mẫu cho PHP và Laravel](../apps/crm/public/integrations/crm-images.txt) về website dưới tên `crm-images.php`. Trong CRM có thể tải tại **Website → Hướng dẫn → Lưu ảnh trên website**. Hàm giải mã WebP, kiểm tra `FileName`, lưu tệp, đổi URL và bỏ chuỗi Base64. Khi tên thiếu hoặc sai định dạng, hàm dùng SHA-256 của nội dung. Nếu tên đã thuộc về ảnh khác, hàm bổ sung mã phân biệt. Khi nhận lại cùng ảnh và tên, hàm dùng lại tệp đã lưu.

```php
// Laravel, sau khi xác thực article.ready
require_once app_path('Support/crm-images.php');
$payload = json_decode($request->getContent(), true, 512, JSON_THROW_ON_ERROR);
$article = crmStoreArticleImages($payload[0], public_path('uploads/crm'), asset('uploads/crm'));
// Lưu $article['Content'] và $article['Image']['Url'] nếu có vào các trường tương ứng.
```

- Đặt quyền ghi cho thư mục ảnh và kiểm tra giới hạn kích thước yêu cầu của máy chủ. Base64 làm dữ liệu ảnh tăng khoảng một phần ba. Chỉ xác nhận bằng HTTP 2xx kèm `{"success":true,"id_post":123}` sau khi lưu ảnh và bài thành công. Khi nhận lại cùng sự kiện đã lưu, trả cùng ID bài.
- CRM **không tự xóa file ảnh đã gửi đi**, kể cả khi xóa bài.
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
