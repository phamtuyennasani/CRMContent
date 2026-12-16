-- Chọn ảnh khi viết bài: có ảnh đại diện hay không và số ảnh trong bài. Bài cũ giữ cách cũ: 1 ảnh đại diện, 2 ảnh trong bài.
ALTER TABLE jobs
  ADD COLUMN image_cover TINYINT(1) NOT NULL DEFAULT 1 COMMENT 'Có tạo ảnh đại diện' AFTER generate_images,
  ADD COLUMN inline_images TINYINT UNSIGNED NOT NULL DEFAULT 2 COMMENT 'Số ảnh trong bài' AFTER image_cover,
  ADD CONSTRAINT ck_jobs_inline_images CHECK (inline_images <= 5);
