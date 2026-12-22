-- Gói theo số bài chọn cả model tạo ảnh được phép, lưu chung bảng customer_models với model viết bài (phân biệt bằng ai_models.purpose).
-- Khách đang được tạo ảnh bằng gói này trước đây dùng được mọi model ảnh đang bật: giữ nguyên quyền đó.
INSERT INTO customer_models (customer_id, model_code)
SELECT c.id, m.code
FROM customers c
JOIN ai_models m ON m.purpose = 'image' AND m.enabled = 1
WHERE c.key_mode = 'service' AND c.quota_mode = 'articles' AND c.allow_images = 1;
