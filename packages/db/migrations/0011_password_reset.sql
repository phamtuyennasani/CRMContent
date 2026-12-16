-- Thêm ở cuối để giữ nguyên giá trị các mã đăng nhập và đổi email đang chờ.
ALTER TABLE otp_challenges
  MODIFY COLUMN purpose ENUM('login', 'change_email', 'password_reset') NOT NULL;
