-- Kết quả kiểm tra gần nhất của nhà cung cấp, để danh sách hiện "Lỗi key" mà không phải gọi lại API.
ALTER TABLE ai_providers
  ADD COLUMN last_error_code  VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT 'NULL: lần kiểm tra gần nhất thành công' AFTER tokens_per_minute,
  ADD COLUMN last_checked_at  DATETIME(3) NULL AFTER last_error_code;
