-- Website mới bắt buộc ký từng yêu cầu (X-Site-Proof). Website chuyển từ hệ thống cũ
-- chưa từng bật thì được đặt 0 khi chuyển dữ liệu, để không làm hỏng tích hợp đang chạy.
ALTER TABLE sites
  ADD COLUMN proof_required TINYINT(1) NOT NULL DEFAULT 1 COMMENT 'Đăng ký khóa ký thì luôn bắt buộc' AFTER signing_public_key;
