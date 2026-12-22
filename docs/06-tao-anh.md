# Tạo ảnh cho bài viết

Khi viết trong CRM, chọn **Ảnh đại diện** nếu cần một ảnh bìa. Chọn **Ảnh trong nội dung** để thêm từ 1 đến 5 ảnh. Bỏ cả hai mục để chỉ viết phần chữ. Nguồn ảnh có thể khác nguồn viết, ví dụ viết bằng key riêng và tạo ảnh bằng hạn mức công ty. Xem [cách tính phí](#7-key-hạn-mức-và-giá).

Khi gọi `POST /v1/article-jobs` hoặc `POST /v1/widget/previews`, thêm các trường sau vào [yêu cầu viết bài](02-api-va-hop-dong-tuong-thich.md#ví-dụ-tạo-bài-có-ảnh).

| Kết quả mong muốn | `generate_images` | `image_cover` | `inline_images` |
|---|---|---|---|
| Không tạo ảnh | `false` hoặc bỏ qua | Bỏ qua | Bỏ qua |
| Mặc định 1 ảnh đại diện và 2 ảnh trong bài | `true` | Bỏ qua | Bỏ qua |
| Chỉ ảnh đại diện | `true` | `true` | `0` |
| Chỉ ảnh trong bài | `true` | `false` | 1–5 |
| Tối đa 6 ảnh | `true` | `true` | `5` |

Khi bật tạo ảnh, `image_cover` mặc định `true`, `inline_images` mặc định 2 và chỉ nhận số nguyên từ 0 đến 5. Tổng phải có ít nhất 1 ảnh. Mỗi trường được áp dụng độc lập. Ví dụ, chỉ gửi `"image_cover": false` cùng `"generate_images": true` sẽ tạo 2 ảnh trong bài.

Giao diện widget có nút bật, tắt tạo ảnh. Khi bật, widget dùng số lượng mặc định. Nếu hạn mức ảnh CRM chỉ còn 1 hoặc 2 lượt, widget ưu tiên ảnh đại diện và dùng lượt còn lại cho ảnh trong bài.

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
| Dàn ý | Chỉ lập dàn ý, chưa chọn ảnh |
| Viết bài, sửa SEO | Dặn AI không tự chèn ảnh và tả rõ thao tác, vật thể, tình huống cụ thể bằng lời |
| Soạn mô tả ảnh (`images`) | Sau khi viết và sửa SEO xong, một lần gọi model viết bài đọc lại nội dung từng phần. AI chọn câu cần minh họa, soạn mô tả, văn bản thay thế và chú thích cho từng ảnh |
| Tạo ảnh (`images`) | Gọi API ảnh riêng cho từng vị trí và lưu tệp |
| Hoàn tất | Lưu bài. Khi xem trước, đọc qua API hoặc gửi webhook, CRM ghép các ảnh hiện có vào bài. Việc sửa ảnh không làm thay đổi HTML gốc |

Vị trí 0 dành cho ảnh đại diện. Các vị trí 1–5 dành cho ảnh trong bài, kể cả khi không có ảnh đại diện. **CRM chọn vị trí chèn lại theo nội dung hiện tại** mỗi lần xem trước hoặc xuất bài.

1. Chỉ xét đoạn văn `p` có nội dung ở cấp ngoài cùng. Bỏ qua đoạn trước H2 đầu tiên, mục hỏi đáp, kết luận, lời kêu gọi hành động và lời dẫn kết thúc bằng dấu hai chấm ngay trước bảng hoặc danh sách. Không đặt ảnh bên trong bảng, danh sách hay trích dẫn.
2. Ưu tiên đoạn chứa câu mà ảnh minh họa. Sau đó đối chiếu mô tả ảnh và tiêu đề phần lúc soạn ảnh với H2, tiêu đề phụ và nội dung từng đoạn. Chèn ngay sau đoạn đã chọn. Riêng đoạn khép lại bài thì ảnh nằm ngay trên đoạn, để bài không kết thúc bằng ảnh. Khi bài được sửa sau đó, ảnh đi theo đoạn còn giống câu cũ nhất.
3. Khi thiếu căn cứ, ưu tiên phần cùng thứ tự H2. Nếu bài không có H2 và thiếu dấu hiệu về nội dung, phân bố ảnh đều theo số đoạn hợp lệ.
4. Ưu tiên các phần riêng. Khi nhiều ảnh cùng phù hợp với một phần, dành phần đó cho ảnh khó chuyển sang vị trí khác hơn. Mỗi đoạn nhận tối đa một ảnh. Nếu thiếu đoạn phù hợp, một số ảnh có thể không được chèn. Ảnh đại diện nằm riêng trong trường `Image`.
5. Tab **Biên tập** hiển thị số phần theo bài hiện tại. CRM giữ nguyên chỉ mục lúc soạn ảnh và HTML gốc trong cơ sở dữ liệu.

Bài viết trước khi có bước soạn mô tả ảnh riêng vẫn dùng mô tả soạn từ dàn ý. Với các bài này, chỉ mục trỏ về phần trong dàn ý và CRM ghép ảnh theo tiêu đề, mục tiêu của phần đó.

Mỗi ảnh chèn trong nội dung có một chú thích ngay dưới ảnh.

```html
<figure>
  <img src="https://crm.example.com/media/thay-day-dan-guitar-0ac149d9234b.webp" alt="Người chơi thay dây đàn guitar" width="1024" height="576" loading="lazy">
  <figcaption>Kiểm tra chốt giữ dây trước khi lên dây đàn.</figcaption>
</figure>
```

CRM giữ thẻ `figcaption` khi xuất bài và bỏ ảnh, chú thích do AI tự chèn vào HTML bản nháp. Website nhận bài qua API hoặc webhook cần cho phép các thẻ `figure`, `img` và `figcaption` khi lọc HTML. Widget dùng ghi chú để biên tập viên tự đăng và chèn ảnh.

## 3. Prompt

### 3.1 Chọn cảnh từ bài đã viết

Mô tả ảnh được soạn **sau khi bài đã viết và sửa SEO xong**, bằng một lần gọi model viết bài (`imagePlanTask` trong [prompts.ts](../packages/core/src/writing/prompts.ts)). CRM gửi tiêu đề, tóm tắt, mở bài và nội dung từng phần H2, mỗi phần tối đa 3.000 ký tự, bỏ mục hỏi đáp và kết luận. Phần H2 cuối cùng của bài cũng không được gửi khi các phần còn lại vẫn đủ cho mỗi ảnh một phần, để ảnh không dồn xuống cuối bài. AI đọc nội dung thật nên cảnh bám đúng điều bài viết, không phải dàn ý dự kiến.

- Với mỗi ảnh trong bài, AI chọn một phần, tìm một câu tả thao tác, vật thể, đặc điểm hoặc tình huống nhìn thấy được và chép nguyên văn vào `quote`. Sau đó mới viết prompt tả đúng điều câu đó nói. CRM dùng câu này để đặt ảnh ngay sau đoạn chứa nó. AI được dặn không lấy những câu cuối của phần cuối cùng.
- Prompt phải gọi đúng tên vật thể, dụng cụ, món ăn, thiết bị hoặc địa điểm bài nêu, kèm chi tiết nhận dạng bài đã tả. Không thêm vật thể, thao tác hoặc dữ kiện bài không có.
- Ảnh đại diện dựa vào tiêu đề, từ khóa chính và mở bài, giúp người đọc nhận ra chủ đề ngay cả khi thu nhỏ và khác cảnh của các ảnh trong bài.
- Ảnh trong bài ưu tiên các phần cách xa nhau và thay đổi góc máy để tránh lặp cảnh.
- Mỗi prompt là một đoạn tiếng Anh 40–90 từ, đủ nghĩa khi gửi riêng cho API ảnh. Câu đầu nêu chủ thể và việc đang diễn ra, sau đó tới địa điểm, vị trí người chụp và nguồn sáng. Yêu cầu kèm một ví dụ mẫu để AI học cách tả.
- Ảnh phải giống ảnh người có mặt ở đó tiện tay chụp bằng điện thoại. Chọn lúc việc đang làm dở, vừa xong hoặc vừa gặp vướng mắc để người đọc thấy tình huống của mình.
- Đặt cảnh ở đúng nơi nội dung nói tới và ghi rõ quốc gia hoặc thành phố. Bài du lịch, du học hay ẩm thực nước ngoài dùng cảnh tại nước đó, ảnh trong bài theo địa điểm của từng phần. Khi nội dung không gắn với nơi nào, dùng thị trường từ phân tích từ khóa, không có thì theo ngôn ngữ của bài (tiếng Việt là Việt Nam). Thiếu địa điểm, model thường vẽ người và nhà cửa không hợp với bài.
- Chỉ thêm người khi cần để giải thích thao tác. Ưu tiên bàn tay, lưng hoặc một phần người. Cả bài nhiều nhất một ảnh thấy rõ mặt.
- Mỗi cảnh có một hoặc hai chi tiết không hoàn hảo, có nguyên nhân ngay trong cảnh. Không làm mọi bề mặt đều cũ hoặc trầy. Không thêm chậu cây, cốc cà phê, laptop để lấp chỗ trống.
- Dùng nguồn sáng có thật ở nơi chụp và đổi giữa các ảnh. Chỉ dùng nắng bình minh, hoàng hôn khi nội dung nói về thời điểm đó. Tránh ánh sáng dịu đều và nền xóa mờ.
- Giấy tờ, hồ sơ, thẻ và màn hình được xuất hiện khi chủ đề cần, nhưng không để lộ thông tin cá nhân. Che theo cách tự nhiên như bàn tay đặt lên, gập lại, để trong bìa, cắt khỏi khung hoặc chụp nghiêng. Không che bằng vệt nhòe hoặc ô xám vì ảnh sẽ lộ là ảnh dựng.
- Bố cục ngang 16:9 với thao tác chính ở dải giữa theo chiều dọc. Chừa khoảng phía trên và dưới để hạn chế mất chi tiết nếu nhà cung cấp trả về ảnh vuông. Theo chiều ngang, chủ thể có thể lệch sang một bên.
- Tránh logo, hình mờ, hoạt hình và đồ họa 3D. Không dựng cảnh có thể bị hiểu là bằng chứng về khách hàng, cơ sở hay kết quả điều trị thực tế.
- Viết `alt` dưới 125 ký tự bằng ngôn ngữ của bài, mô tả đúng cảnh, tránh nhồi từ khóa.
- Với mỗi ảnh trong bài, `subject` là cụm 3–7 từ mô tả cảnh để CRM đặt tên tệp.
- Mỗi ảnh trong bài có thêm `caption`. AI viết một câu ngắn bằng ngôn ngữ của bài, tối đa 160 ký tự, giải thích chi tiết đáng chú ý trong ảnh và liên hệ với phần đang đọc. Tránh lặp lại câu trích, tiêu đề hay văn bản thay thế.

Ví dụ kết quả khi chọn ảnh đại diện và 2 ảnh trong bài. `sectionIndex` là thứ tự H2 trong bài đã viết.

```json
{
  "images": {
    "cover": { "prompt": "...", "alt": "..." },
    "inline": [
      { "sectionIndex": 2, "quote": "Luồn đầu dây qua chốt rồi kéo căng trước khi lên dây.", "prompt": "...", "subject": "Thay dây đàn guitar", "alt": "...", "caption": "..." },
      { "sectionIndex": 4, "quote": "Đặt túi hút ẩm trong hộp đàn khi trời nồm.", "prompt": "...", "subject": "Đàn guitar trong hộp có đệm", "alt": "...", "caption": "..." }
    ]
  }
}
```

Lần gọi này được ghi trong nhật ký AI của bài với tên **Soạn mô tả ảnh** và tính phí theo token của model viết bài. Với gói Credit, khoản tạm giữ của bài có ảnh đã gồm lần gọi này.

### 3.2 Bước viết bài

Bước viết không còn nhận gợi ý ảnh. Khi bài có ảnh trong nội dung, `articleImagePrompt` dặn AI không tự viết thẻ `img`, `figure`, `figcaption` hay lời dẫn như "xem hình bên dưới", và tả rõ thao tác, vật thể hoặc tình huống cụ thể bằng lời. Nội dung vì thế có nghĩa ngay cả khi ảnh không tải được.

CRM lưu chú thích dạng văn bản trong `article_images.caption`. Khi bài thay đổi thứ tự các phần, chú thích luôn đi cùng ảnh. Bài cũ chưa có chú thích hoặc ảnh có chú thích rỗng dùng `alt` khi hiển thị và xuất bài. Ảnh đại diện nằm riêng trong `Image`.

### 3.3 Hoàn thiện trước khi gọi API ảnh

`normalizeImagePlans` nối `imagePromptSuffix` vào từng mô tả, kể cả mô tả dự phòng. Phần này yêu cầu ảnh ngang 16:9 như chụp bằng điện thoại thường: màu mộc, sáng tối không đều, nhiễu nhẹ ở vùng tối, hậu cảnh vẫn nhận ra được, người bình thường, hợp với địa điểm, không để ý máy ảnh, thông tin cá nhân được che tự nhiên. Tránh kiểu ảnh kho, ánh sáng studio, làm mịn da, tăng nét quá mức, chữ và logo.

Khi sửa phần này, không yêu cầu thêm chi tiết bề mặt, dấu vết sử dụng hoặc bố cục cân giữa. Model thường làm quá tay khiến ảnh dễ lộ là ảnh AI.

Thay đổi prompt chỉ áp dụng cho bài soạn mô tả ảnh sau khi cập nhật. Ảnh và prompt đã lưu giữ nguyên. Muốn có ảnh theo prompt mới cho bài cũ, viết lại bài và chọn "Tạo ảnh mới".

### 3.4 Khi AI trả thiếu hoặc sai

- Câu trong `quote` phải có thật trong bài. Nếu câu nằm ở phần khác với `sectionIndex`, CRM lấy phần chứa câu đó. Câu không tìm thấy hoặc ngắn hơn 4 từ thì bỏ, ảnh vẫn giữ mô tả và phần đã chọn.
- Nếu `sectionIndex` sai hoặc trùng và có phần khác để chọn, CRM chọn lại phần, thay mô tả, `alt` và chú thích theo phần mới.
- Với prompt thiếu, ngắn hơn 8 từ hoặc trùng prompt trước, CRM dùng tiêu đề và tóm tắt bài cho ảnh đại diện. Với ảnh trong bài, CRM dựa vào tiêu đề và 200 ký tự đầu của phần, luân phiên góc cận cảnh và góc ngang tầm mắt.
- Lần soạn mô tả ảnh dùng tối đa `512 + 512 × N` token đầu ra cho `N` ảnh, kể cả ảnh đại diện. Ví dụ 3 ảnh dùng trần 2.048 token, 6 ảnh dùng trần 3.584 token. Model có **Giới hạn token dàn ý** riêng được cộng thêm phần chênh so với mặc định 2.048.
- Khi AI dùng hết trần mà chưa trả kết quả, CRM gọi lại một lần với trần của bước viết bài. Nếu vẫn hỏng, trả sai định dạng hoặc lỗi mạng, CRM dùng mô tả dự phòng ở trên cho mọi ảnh. Bài đã viết xong vẫn được giữ.
- Dàn ý dùng tối đa 2.048 token đầu ra, có hay không có ảnh.

## 4. Lỗi và thử lại

| Trường hợp | CRM xử lý |
|---|---|
| Lỗi mạng, quá tải, hết giờ hoặc không xử lý được tệp ảnh | Tối đa **3 lần thử cho từng ảnh** trong mỗi lượt tạo hoặc tạo lại, mặc định chờ 5 giây giữa hai lần |
| Lỗi cố định như model không tồn tại hoặc yêu cầu bị từ chối do nội dung | Dừng thử ảnh đó, ghi lý do và tiếp tục xử lý các ảnh khác |
| API từ chối kích thước mặc định | Có thể gửi thêm một yêu cầu bỏ `size` trong cùng lần thử theo [mục 1](#1-nhà-cung-cấp-tạo-ảnh). Mỗi lần gửi đều tính vào giới hạn của nhà cung cấp CRM |
| Bài đã viết xong nhưng còn ảnh lỗi | Bài vẫn có trạng thái `ready`. CRM báo số ảnh thiếu. Kết quả và webhook chỉ kèm ảnh có thể sử dụng |

Mỗi POST tạo ảnh chờ tối đa 180 giây. Nếu nhà cung cấp trả URL, bước tải ảnh chờ tối đa 120 giây. Thời gian chờ lượt gọi nhà cung cấp và thời gian tải ảnh có thể kéo dài quá trình viết.

Số lần thử **viết bài** là cài đặt riêng `writerMaxAttempts` (1–5, mặc định 3). Khi lỗi có thể thử lại, worker chờ 30 giây, 2 phút, rồi 5 phút cho các lần tiếp theo. Worker tiếp tục từ phần đã lưu. Thời gian chờ hạn mức tạm thời của nhà cung cấp không làm mất thêm lượt thử.

## 5. Sau khi có ảnh

Chỉ sửa ảnh khi bài ở trạng thái `ready` và không có lượt giao đang chờ hoặc đang gửi. Trong chi tiết bài, bạn có thể sửa `alt` (tối đa 300 ký tự), gỡ hoặc đưa ảnh trở lại, sửa mô tả và tạo lại. Khôi phục ảnh chưa có tệp sẽ đưa ảnh về trạng thái lỗi để bạn tạo lại.

- **Tạo lại ảnh** nhận mô tả 10–2.000 ký tự. Mỗi ảnh được yêu cầu tạo lại tối đa **5 lần**, tính cả lần đã xếp hàng rồi hủy. Chỉ hủy được khi đang chờ. Ảnh cũ được giữ đến khi có ảnh mới và vẫn dùng được nếu tạo lại thất bại.
- **Bài đã giao thành công** cần được cập nhật trực tiếp trên website nếu đổi ảnh trong CRM. Nút **Gửi lại** chỉ dành cho lượt giao đã lỗi. Xem [quy tắc giao bài](02-api-va-hop-dong-tuong-thich.md#a6-webhook-gửi-về-website).
- **Viết lại trong CRM** có tùy chọn **Tạo ảnh mới** nếu bài gốc yêu cầu ảnh. Bỏ chọn để viết bài mới không kèm ảnh. API `POST /v1/articles/:article_id/rewrites` tạo bản xem trước mới và không nhận tùy chọn ảnh.
- **Dịch bằng widget** dùng danh sách ảnh từ bản gốc. Bước dịch không gọi API tạo ảnh mới. Khi đăng, kiểm tra lại chú thích và văn bản thay thế cho từng ngôn ngữ.

## 6. Lưu và gửi ảnh

- Ảnh mới được xoay theo EXIF rồi cắt theo vùng nổi bật để vừa khung 16:9, tối đa 1024 × 576 px. CRM giữ đúng tỷ lệ vật thể và không phóng to ảnh nhỏ. Ví dụ, ảnh 800 × 800 px cho ra ảnh 800 × 450 px.
- CRM lưu WebP ở `MEDIA_DIR` với chất lượng 80, loại bỏ thông tin ẩn và ghi kích thước thực tế vào cơ sở dữ liệu. Các ảnh đã lưu vẫn giữ nguyên tệp và đường dẫn.
- CRM và worker phải cùng đọc được thư mục này, tức là chạy cùng máy hoặc dùng chung ổ đĩa. Sao lưu phải gồm cả thư mục này.
- Ảnh đại diện lấy tên theo `Slug` của bài. Các ảnh trong bài lấy tên theo `subject` của từng cảnh, dùng `alt` khi thiếu mô tả. CRM chuyển thành chữ thường không dấu, nối các từ bằng dấu gạch ngang, giới hạn phần mô tả ở 60 ký tự và thêm 12 ký tự từ mã ảnh để tránh trùng.
- Tên mới được cố định khi lưu tệp. CRM phát ảnh tại `{PUBLIC_URL}/media/<tên-ảnh>.webp` và dùng hai ký tự đầu của mã 12 ký tự để chia thư mục trong `MEDIA_DIR`. Ảnh cũ giữ nguyên URL và vị trí trên đĩa. Nút **Tải ảnh** và webhook vẫn đề xuất tên mô tả cho các ảnh cũ.
- CRM chỉ tải ảnh từ `url` HTTPS công khai. Ảnh tải về và dữ liệu giải mã từ `b64_json` đều phải là ảnh hợp lệ, tối đa 20 MiB.

API máy chủ trả ảnh đại diện trong `Image` và chèn ảnh trong bài vào `Content` dưới dạng `figure`. Kết quả API widget có thêm `Images[]` gồm thông tin tệp và URL để tải ảnh, kể cả mảng rỗng khi không có ảnh. Chỉ webhook `article.ready` gửi kèm dữ liệu tệp trong `Images[].Base64`.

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

### 6.2 Đóng logo và lồng khung

Mỗi website giữ tối đa một logo và một khung. Vào **Website → chọn website → Logo và khung ảnh** để tải tệp lên. Trong **Cách áp dụng**, chọn **Không đóng**, **Đóng logo**, **Lồng khung** hoặc **Cả hai** riêng cho **Ảnh đại diện** và **Ảnh trong bài**. Khi thêm website mới, bạn có thể tải logo ngay ở biểu mẫu. CRM sẽ bật đóng logo cho cả hai loại ảnh.

| Kiểu | Tệp nhận | Cách đóng |
|---|---|---|
| Logo | PNG nền trong suốt, WebP hoặc JPEG, tối đa 2 MB | Kéo để chọn vị trí và kích thước. Mặc định ở góc trên bên trái, cách mép 2,5% chiều rộng, nằm gọn trong 22% chiều rộng và 16% chiều cao ảnh |
| Khung | PNG hoặc WebP tỉ lệ 16:9, từ 1024 × 576 px, vùng giữa trong suốt, tối đa 2 MB | Ảnh được cắt và co cho vừa vùng trong suốt, khung phủ lên trên |

- **Khung** cần có vùng trong suốt chiếm ít nhất 40% chiều rộng và 40% chiều cao. CRM tự tìm vùng này khi tải lên và báo lỗi nếu tệp sai tỉ lệ hoặc không có vùng trong suốt. Vì ảnh được co vào đúng vùng đó, dải dày của khung (ví dụ dải hotline ở đáy) không che mất nội dung ảnh.
- **Cả hai** dùng được khi đã chọn đủ hai tệp. CRM lồng khung trước rồi đặt logo lên trên. Bạn có thể kéo logo đến bất kỳ vị trí nào, kể cả trên viền khung. Khi gỡ một tệp, các ảnh đang chọn **Cả hai** chuyển sang dùng tệp còn lại. Bấm **Hoàn tác** trước khi lưu để khôi phục lựa chọn cũ.
- **Xem trước** trên ảnh mẫu ngay khi chọn tệp. Chuyển giữa **Ảnh gốc**, **Logo**, **Khung ảnh** và **Cả hai** để so sánh. Để áp dụng cho ảnh thật, chọn trong **Cách áp dụng** rồi bấm **Lưu cài đặt ảnh**. Tệp mới chỉ được gửi lên khi lưu.
- **Chỉnh logo** khi xem trước **Logo** hoặc **Cả hai**. Kéo logo đến vị trí cần đóng, kéo một góc hoặc dùng thanh **Kích thước** để thu phóng theo đúng tỉ lệ. Chọn logo rồi dùng phím mũi tên để dịch từng pixel, giữ Shift để dịch mỗi lần 10 px.
- **Xoay logo** bằng cách kéo nút tròn trên ảnh, chỉnh thanh **Góc xoay** hoặc nhập số độ từ −180 đến 180 vào ô bên cạnh. Nhấn Enter để chốt góc vừa nhập hoặc Esc để quay lại góc trước đó. Góc âm nghiêng sang trái, góc dương nghiêng sang phải. Giữ Shift khi kéo nút tròn để xoay từng 15°. Nút mũi tên cạnh số độ đưa riêng góc xoay về 0°. Khi xoay gần mép, CRM giữ toàn bộ dấu trong ảnh.
- Kéo thanh **Độ mờ** sang trái để logo nhạt dần. Mức **100%** giữ nguyên độ đậm của tệp gốc. Mức **0%** ẩn logo nhưng vẫn giữ tệp và vị trí đã chọn. Nút **Đặt lại** đưa vị trí, kích thước, góc xoay và độ mờ về mặc định.
- Vị trí, kích thước, góc xoay và độ mờ dùng chung cho các loại ảnh chọn **Đóng logo** hoặc **Cả hai** của cùng website. Khung giữ nguyên khi xoay hoặc làm mờ logo. CRM lưu tọa độ vùng bao sau khi xoay và độ dài cạnh lớn hơn trước khi xoay trên ảnh mẫu 1024 × 576 px rồi điều chỉnh theo cỡ ảnh thực tế. Logo có thể thu nhỏ đến 16 px ở cạnh dài và phóng tối đa bằng tệp đã chuẩn hóa, trong giới hạn của ảnh mẫu.
- **Áp dụng**: cài đặt dùng cho ảnh tạo sau khi lưu, gồm cả ảnh tạo lại. Việc đóng ảnh chạy trong CRM, không đưa vào prompt và không tính thêm phí. Nếu bước đóng lỗi, CRM vẫn lưu ảnh chưa đóng để không mất lượt tạo ảnh đã trả tiền.
- **Bản gốc**: CRM lưu thêm bản chưa đóng cạnh tệp ảnh với đuôi `.orig.webp`. Bản này không được phát qua `/media` và cần được sao lưu cùng `MEDIA_DIR`.
- **Đóng lại cho bài đã có ảnh**: mở bài, vào **Biên tập → Hình ảnh**, chọn **Đóng lại logo, khung**. CRM lấy bản gốc, đóng theo cài đặt hiện tại của website và không gọi API tạo ảnh. Nếu website đã tắt đóng ảnh, ảnh trở về bản gốc. Ảnh tạo trước khi có tính năng này không có bản gốc riêng nên được đóng trực tiếp lên tệp đang dùng.
- **URL mới**: URL ảnh không đổi nội dung sau khi phát, nên mỗi lần đóng lại tạo tệp và URL mới. Ảnh cũ vẫn giữ URL cũ. Bài đã giao thành công cần được cập nhật ảnh trực tiếp trên website.

Cài đặt nằm ở bảng `site_image_overlays`, đường dẫn bản gốc ở `media_files.original_path` (migration `0014_site_image_overlays`). Migration `0015_logo_layout` thêm cột `logo_layout`. Giá trị `NULL` giữ cách đóng mặc định cho các website hiện có. Migration `0016_combined_overlays` thêm lựa chọn `both` cho cả hai loại ảnh, giữ nguyên các lựa chọn cũ. Chạy `pnpm crm migrate` trước khi khởi động lại CRM và worker.

## 7. Key, hạn mức và giá

### Chọn nguồn ảnh

| Nơi gửi yêu cầu | Cách chọn |
|---|---|
| CRM | Chọn **API tạo ảnh của CRM** hoặc **Key ảnh đã lưu** nếu có quyền sử dụng. Chọn nguồn viết và nguồn ảnh riêng |
| `POST /v1/article-jobs` | Dùng nguồn ảnh CRM kể cả khi viết bằng key riêng. `image_model` là mã model ảnh đang bật trong `GET /v1/models`. Nếu bỏ qua, CRM chọn model mặc định hoặc model khả dụng đầu tiên |
| `POST /v1/widget/previews` | Chọn `image_source` là `service` (CRM), `connection` (key ảnh mặc định đã lưu của khách trong chế độ công ty) hoặc `web` (key ảnh của website). Xem [các trường gửi kèm](02-api-va-hop-dong-tuong-thich.md#a3-api-widget-gọi-từ-trình-duyệt) |

Ví dụ, trang quản trị đã khai báo `apiImageLocal` trong `AIConfig` có thể chọn viết bằng gói CRM và tạo ảnh bằng key website. Ở chiều ngược lại, khách có thể viết bằng key riêng nhưng vẫn dùng lượt ảnh hoặc Credit của công ty. Các trường `image_source`, `image_api_key`, `image_base_url` và `connection_id` dành riêng cho widget.

### Khoản tạm giữ và quyết toán

| Nguồn ảnh | Khoản tính cho phần ảnh |
|---|---|
| CRM ở chế độ `single` | Không trừ hạn mức khách hàng. Nhà cung cấp vẫn có thể tính phí API |
| Công ty, gói Credit | Model ảnh cần có giá Credit cho mỗi ảnh. Tạm giữ theo số ảnh yêu cầu và chỉ trừ số ảnh tạo thành công |
| Công ty, gói theo số bài, không giới hạn bài hoặc chỉ dùng key viết riêng | Gói theo số bài có số ảnh riêng cho cả gói; hai nhóm còn lại có thể đặt số ảnh mỗi tháng dương lịch. Tạm giữ số ảnh yêu cầu và chỉ trừ số ảnh tạo thành công. Hạn mức `null` nghĩa là không giới hạn số ảnh |
| Key ảnh của khách hoặc website | Nhà cung cấp tính trực tiếp cho chủ key. CRM không trừ Credit hay lượt ảnh cho phần này |

Với gói theo số bài, công ty nhập số bài và số ảnh ngay trong [gói dịch vụ](05-che-do-ban-giao.md#gói-dịch-vụ-theo-số-ngày); nhập 0 ảnh là không cho tạo ảnh. Công ty cũng chọn các model tạo ảnh khách được dùng; yêu cầu không chỉ định model sẽ lấy model mặc định trong số đó. Gói theo Credit không cần chọn model, khách dùng được mọi model ảnh có giá Credit. Công tắc **Cho phép tạo ảnh** ở từng khách tắt được quyền tạo ảnh bằng API công ty, dù gói có cấp ảnh. Gói cần còn hiệu lực vào ngày viết. Hạn mức bài và ảnh tính riêng. Ví dụ, viết bằng gói số bài kèm 3 ảnh của công ty giữ 1 bài và 3 lượt ảnh. Nếu chỉ tạo được 2 ảnh, CRM trả lại 1 lượt ảnh.

Với gói Credit, khi cả chữ và ảnh dùng nguồn CRM, hệ thống cộng Credit dự trù phần chữ và Credit theo số ảnh rồi làm tròn lên Credit nguyên. Nếu chỉ một phần dùng CRM, CRM chỉ giữ cho phần đó. Hạn mức của gói không đủ thì lấy tiếp từ [Credit mua thêm](05-che-do-ban-giao.md#credit-mua-thêm). Khi quyết toán, khách chỉ bị trừ số ảnh đã lưu được. Thiếu số token của phần chữ hoặc vượt khoản giữ sẽ chờ đối soát. Xem [cách trừ Credit](05-che-do-ban-giao.md#giá-credit-và-cách-trừ-credit).

Mỗi yêu cầu **tạo lại** bằng nguồn CRM kiểm tra lại quyền, model và giá hiện tại. CRM giữ riêng chi phí một ảnh hoặc một lượt ảnh theo gói. Với ảnh dùng key riêng, CRM cần kết nối ảnh mặc định hiện tại của khách. Key gửi kèm từ website lúc viết bài đã được xóa khi bài hoàn tất.

### Giới hạn của nhà cung cấp

Các tác vụ dùng chung một nhà cung cấp CRM cùng chịu giới hạn số yêu cầu đồng thời, số yêu cầu mỗi phút và số token mỗi phút. Phạm vi gồm viết, dịch, sửa SEO, tạo ảnh, tạo lại ảnh và nhóm từ khóa. Các yêu cầu bằng key riêng không dùng hạn mức chung này.

CRM tính trên 60 giây gần nhất. Trước khi gửi, CRM dự trù số byte UTF-8 của prompt cộng 64 và trần token đầu ra nếu có. Khi nhận đủ dữ liệu sử dụng, CRM tính lại theo số token thực tế. Khi tạm hết lượt, worker chờ. Nếu riêng một yêu cầu đã vượt trần token mỗi phút, hãy rút ngắn nội dung hoặc tăng giới hạn. Xem [cách tính](../packages/core/src/ai/limits.ts).

## 8. Khi không tạo được ảnh

Nếu không có nguồn ảnh khả dụng, vẫn có thể viết phần chữ. Kiểm tra nguồn ảnh độc lập với model viết. Khi dùng widget, kiểm tra `images.service` và `images.connection` trong `GET /v1/widget/models` cùng cấu hình `apiImageLocal` của website.

| Lỗi khi tạo bài | Cách xử lý |
|---|---|
| 400 `invalid_image_count` | Nếu muốn bỏ toàn bộ ảnh, tắt `generate_images`. Nếu bật, chọn ít nhất một ảnh |
| 400 `invalid_request` | Kiểm tra `inline_images` có phải số nguyên 0–5 và các trường có được API đang dùng hỗ trợ |
| 403 `images_not_allowed` | Kiểm tra quyền tạo ảnh công ty và thời hạn gói |
| 422 `images_not_available` | Kiểm tra đã bật model ảnh hoặc có kết nối ảnh cần dùng |
| 400 `model_unavailable` | Cập nhật mã model ảnh đã chọn theo danh sách đang bật |
| 422 `credit_price_unavailable` | Đặt giá Credit cho model ở Bảng giá hoặc chọn model đã có giá |
| 429 `images_exhausted` | Giảm số ảnh cho phù hợp với số ảnh còn lại, đổi nguồn ảnh hoặc bỏ tạo ảnh |

Nếu model ảnh bị tắt sau khi đã hẹn, worker có thể hoàn thành phần chữ và ghi lỗi các ảnh thiếu. Tệp ảnh đã lưu vẫn còn. Muốn tạo lại bằng nguồn CRM, cần bật lại model và nhà cung cấp tương ứng.

Với lịch của khách trong CRM, tùy chọn **Viết trước 15 phút, đăng đúng giờ hẹn** dùng cùng khoảng chuẩn bị cho bài có ảnh và bài chỉ có chữ. Tùy chọn **Đến giờ mới viết, xong thì gửi** và lịch qua API máy chủ bắt đầu viết vào giờ hẹn. Nếu tạo ảnh hoặc chờ hạn mức kéo dài, CRM có thể giao bài sau giờ dự kiến.
