-- Credit khách mua thêm ngoài gói Theo Credit: không cấp lại hằng tháng, không hết hạn, không tính vào giới hạn ngày và tháng.
-- Số dư = tổng credits của khách trừ tổng extra_amount của các khoản đang giữ hoặc đã dùng.
CREATE TABLE credit_topups (
  id           CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  customer_id  CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  request_id   CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT 'Mã của form, gửi lại không cộng trùng',
  credits      DECIMAL(14, 2) NOT NULL COMMENT 'Dương: khách mua thêm. Âm: trừ bớt khi nhập nhầm hoặc hoàn tiền',
  amount_vnd   DECIMAL(15, 0) NOT NULL DEFAULT 0 COMMENT 'Tiền khách trả (dương) hoặc tiền trả lại khách (âm)',
  note         VARCHAR(500) NULL COMMENT 'Ghi chú nội bộ, khách không thấy',
  created_by   CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  created_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_credit_topups_request (request_id),
  KEY ix_credit_topups_customer (customer_id, created_at, id),
  KEY ix_credit_topups_user (created_by),
  CONSTRAINT fk_credit_topups_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE CASCADE,
  CONSTRAINT fk_credit_topups_user FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT ck_credit_topups_sign CHECK ((credits > 0 AND amount_vnd >= 0) OR (credits < 0 AND amount_vnd <= 0))
) ENGINE = InnoDB;

-- Phần của khoản giữ hoặc khoản đã trừ lấy từ Credit mua thêm. Phần còn lại (amount - extra_amount) tính vào hạn mức của gói.
ALTER TABLE quota_reservations
  ADD COLUMN extra_amount DECIMAL(14, 2) NOT NULL DEFAULT 0 COMMENT 'Phần của amount lấy từ Credit mua thêm' AFTER held_amount,
  ADD KEY ix_quota_extra (customer_id, extra_amount),
  ADD CONSTRAINT ck_quota_extra CHECK (extra_amount >= 0 AND extra_amount <= amount AND (extra_amount = 0 OR quota_mode = 'credits'));
