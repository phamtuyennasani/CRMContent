-- Giới hạn token đầu ra của bước lập dàn ý, chỉnh theo từng model viết bài.
-- Model suy luận tính cả token suy luận vào đầu ra nên cần trần cao hơn mặc định.
ALTER TABLE ai_models
  ADD COLUMN outline_tokens INT UNSIGNED NULL COMMENT 'Trần token đầu ra khi lập dàn ý; NULL là dùng mặc định của hệ thống' AFTER image_size;
