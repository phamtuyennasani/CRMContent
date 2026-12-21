# Duyệt nội dung trước khi gửi cho website

Trong **Bài viết**, mở một bài rồi chọn **Biên tập**. Đọc cả ba phần ngay cả khi điểm SEO đạt 100. Điểm này chỉ phản ánh các tiêu chí SEO nội dung của CRM.

| Phần | Việc cần kiểm tra |
| --- | --- |
| SEO | Đọc tiêu đề và mô tả cùng với bài. Kiểm tra slug, đề mục, đoạn lặp, độ dài và cách dùng từ khóa. Nếu thiếu liên kết nội bộ, xem danh mục website đã đồng bộ chưa và có trang phù hợp không. |
| AEO | Đọc 1–3 câu đầu. Với từng câu hỏi trong dàn ý, đọc đoạn mà hệ thống tìm thấy. Nếu người đọc hỏi thời hạn, kiểm tra cả độ dài thời hạn lẫn thời điểm bắt đầu tính. |
| GEO | Đối chiếu câu trong bài với ghi chú của từng phần, trích đoạn và trang gốc. Kiểm tra số liệu, đơn vị, đối tượng, ngoại lệ và ngày hiệu lực. Khi thiếu nguồn, thu hẹp kết luận hoặc bỏ chi tiết chưa có căn cứ. |

## Khi nào CRM giữ bài

Worker kiểm tra cả tiêu đề, mô tả, tóm tắt, nội dung và phần chữ đi kèm ảnh. Các dấu hiệu sau có thể khiến bài cần duyệt.

- Cam kết quá mức, chẳng hạn lời hứa tăng doanh thu 999%.
- Khẳng định nhạy cảm thiếu căn cứ phù hợp, chẳng hạn về quy định, an toàn, liều lượng hoặc tài chính.
- Câu có dấu hiệu đảo nghĩa, thay số liệu hoặc mở rộng phạm vi so với ghi chú và trích đoạn.

Cảnh báo số liệu thông thường, thiếu tư liệu web hoặc thiếu câu trả lời AEO riêng lẻ không tự động giữ bài. Với các bài cần duyệt, kể cả bản dịch, CRM vẫn hoàn tất bài và tính hạn mức theo lượng sử dụng. Nếu đã bật tự gửi, CRM tắt tự gửi và bỏ giờ hẹn đăng, giữ lại thời điểm hẹn viết. Worker chưa xếp webhook.

**Sau khi duyệt**, chọn **Gửi bài** và xác nhận nếu bài đã sẵn sàng. Website có thể đăng ngay khi nhận. Lịch đăng cũ không tự khôi phục. Nếu cần thay đổi nội dung, có thể dùng **Viết lại** để tạo phiên bản mới có tính phí riêng.

## Cách đọc kết quả

- **SEO** tính tỷ lệ tiêu chí đạt trên các tiêu chí áp dụng, làm tròn lên. Thiếu từ khóa chính thì điểm bằng 0. Các mốc 30–60 ký tự cho tiêu đề SEO và 120–160 ký tự cho mô tả chỉ dùng để tham khảo. Khi phát hiện khả năng gõ sai từ khóa, CRM gợi ý đối chiếu với tiêu đề và slug rồi loại các tiêu chí khớp từ khóa khỏi điểm. Không tính chú thích ảnh vào số từ. Kiểm tra riêng văn bản thay thế và chú thích.
- **AEO** tìm đoạn có liên quan đến câu hỏi. Tiêu đề câu hỏi không tự được tính là câu trả lời. Nếu không có dàn ý, hệ thống vẫn kiểm tra mở bài.
- **GEO** lưu tối đa ba ghi chú dữ kiện cho mỗi phần dàn ý. Mỗi ghi chú trỏ tới một trích đoạn web theo số thứ tự bắt đầu từ 1. Trạng thái tìm thấy nguồn chỉ cho biết hệ thống đã nhận được tư liệu. Đọc trang gốc trước khi sử dụng một thông tin quan trọng.

Bộ kiểm tra dùng quy tắc đối chiếu từ ngữ, con số và cụm điều kiện, chủ yếu cho tiếng Việt và tiếng Anh. Có thể bỏ sót hoặc cảnh báo nhầm, nhất là khi diễn đạt khác nguồn. Cần kiểm tra riêng ảnh thực tế, HTML trên website, khả năng lập chỉ mục và hiệu quả tìm kiếm sau khi đăng. Báo cáo không xác nhận tính đúng của mọi dữ kiện hay bảo đảm thứ hạng và lượt trích dẫn của AI.

## Tích hợp và nâng cấp

Triển khai CRM, widget và worker cùng phiên bản. Báo cáo v5 dùng cột JSON hiện có, không cần đổi lược đồ cơ sở dữ liệu. Trang chi tiết đánh giá lại nội dung hiện tại khi mở bài. Danh sách và API trả báo cáo đã lưu khi hoàn tất, vì vậy điểm bài cũ có thể khác. Việc mở lại bài cũ không đổi nội dung, lịch hoặc lệnh giao đã tạo.

- [Prompt](../packages/core/src/writing/prompts.ts) giữ nguyên bảy trường đầu ra. Dàn ý nội bộ có thêm `sections[].evidence`. Khi sửa nội dung, AI nhận lại dàn ý và trích đoạn trong ngân sách tối đa hai lượt sửa SEO và AEO. Lượt sửa có thể phát sinh chi phí ngay cả khi bản nháp được giữ lại.
- [Worker](../packages/core/src/jobs/writer.ts) chỉ nhận bản sửa nếu điểm SEO tăng hoặc giữ nguyên và giảm số mục AEO còn thiếu. Bộ kiểm tra còn so sánh liên kết, câu trả lời, dữ kiện và cảnh báo trước và sau khi sửa.
- [API trạng thái](02-api-va-hop-dong-tuong-thich.md) trả `seo_report` khi bài đã hoàn tất. Báo cáo v5 có thêm `aeo`, `geo`, `reviewRequired` và `autoDeliveryHeld`. Trường cuối ghi nhận quyết định tại thời điểm hoàn tất. Đọc `delivery_status` để biết bài đã giao hay chưa. Các tích hợp tự lấy nội dung qua `/result` cần kiểm tra `reviewRequired` trước khi đăng.
- [Script chấm trực tiếp trong CMS](../apps/widget/src/seo-score.ts) đánh giá các trường nhập tại chỗ. Script này không có dàn ý và trích đoạn của worker. Mở báo cáo trong CRM để đối chiếu nguồn và câu hỏi.
