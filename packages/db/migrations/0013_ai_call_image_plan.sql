-- Mô tả ảnh được soạn bằng một lần gọi AI riêng sau khi bài viết xong, đọc nội dung thật của bài
-- (trước đây nằm chung trong lần gọi lập dàn ý). Lần gọi này dùng model viết bài và tính theo token.
ALTER TABLE ai_calls
  MODIFY stage ENUM('outline', 'draft', 'seo_repair', 'keyword', 'image', 'image_plan') NOT NULL;
