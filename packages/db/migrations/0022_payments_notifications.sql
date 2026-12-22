-- Giá bán của gói và của từng lần đăng ký. NULL: chưa đặt giá (gói có từ trước), không tính là khách còn nợ. 0: miễn phí.
ALTER TABLE subscription_plans
  ADD COLUMN price_vnd DECIMAL(15, 0) NULL COMMENT 'Giá bán cả gói. NULL: chưa đặt giá' AFTER quantity,
  ADD CONSTRAINT ck_subscription_plans_price CHECK (price_vnd IS NULL OR price_vnd >= 0);

ALTER TABLE subscriptions
  ADD COLUMN price_vnd DECIMAL(15, 0) NULL COMMENT 'Tiền khách phải trả cho chu kỳ này. NULL: chưa đặt giá' AFTER quantity,
  ADD KEY ix_subscriptions_price (price_vnd, starts_at),
  ADD CONSTRAINT ck_subscriptions_price CHECK (price_vnd IS NULL OR price_vnd >= 0);

-- Tiền công ty đã nhận cho từng chu kỳ. CRM không thu tiền, chỉ ghi lại.
-- Doanh thu = tổng amount_vnd. Còn nợ = price_vnd - tổng của receive và correction: hoàn tiền cho khách không làm khách nợ lại.
-- Xóa khách hàng vẫn giữ số tiền để báo cáo các tháng trước không đổi.
CREATE TABLE subscription_payments (
  id               CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  customer_id      CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT 'NULL: khách đã xóa',
  subscription_id  CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  request_id       CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT 'Mã của form, gửi lại không ghi trùng',
  kind             ENUM('receive', 'refund', 'correction') NOT NULL COMMENT 'Nhận tiền, hoàn tiền cho khách, sửa lần nhập nhầm',
  amount_vnd       DECIMAL(15, 0) NOT NULL COMMENT 'Dương khi nhận tiền, âm khi hoàn tiền hoặc sửa nhập nhầm',
  paid_on          DATE NOT NULL COMMENT 'Ngày nhận hoặc hoàn tiền theo giờ Việt Nam, dùng cho báo cáo tháng',
  note             VARCHAR(500) NULL COMMENT 'Ghi chú nội bộ, khách không thấy',
  created_by       CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  created_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_subscription_payments_request (request_id),
  KEY ix_subscription_payments_subscription (subscription_id, kind, amount_vnd),
  KEY ix_subscription_payments_customer (customer_id, created_at, id),
  KEY ix_subscription_payments_day (paid_on, customer_id),
  KEY ix_subscription_payments_user (created_by),
  CONSTRAINT fk_subscription_payments_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE SET NULL,
  CONSTRAINT fk_subscription_payments_subscription FOREIGN KEY (subscription_id) REFERENCES subscriptions (id) ON DELETE SET NULL,
  CONSTRAINT fk_subscription_payments_user FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT ck_subscription_payments_amount CHECK ((kind = 'receive' AND amount_vnd > 0) OR (kind <> 'receive' AND amount_vnd < 0))
) ENGINE = InnoDB;

-- Tiền bán Credit mua thêm cũng được giữ khi xóa khách hàng.
ALTER TABLE credit_topups
  DROP FOREIGN KEY fk_credit_topups_customer,
  MODIFY COLUMN customer_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT 'NULL: khách đã xóa',
  ADD CONSTRAINT fk_credit_topups_owner FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE SET NULL;

ALTER TABLE settings
  MODIFY COLUMN section ENUM('runtime', 'smtp', 'keywords', 'notifications') NOT NULL;

-- Email chờ gửi và đã gửi: nhắc khách về gói, cảnh báo hệ thống cho quản trị. dedupe_key giữ cho mỗi việc chỉ báo một lần.
CREATE TABLE notifications (
  id               CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  dedupe_key       VARCHAR(190) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  kind             VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  customer_id      CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  recipient        VARCHAR(254) NOT NULL,
  content          JSON NOT NULL COMMENT 'Tiêu đề và nội dung thư dạng văn bản',
  status           ENUM('pending', 'sent', 'failed') NOT NULL DEFAULT 'pending',
  attempt_count    TINYINT UNSIGNED NOT NULL DEFAULT 0,
  next_attempt_at  DATETIME(3) NOT NULL,
  sent_at          DATETIME(3) NULL,
  error_message    VARCHAR(500) NULL,
  created_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  expires_at       DATETIME(3) NOT NULL COMMENT 'Xóa sau mốc này',
  PRIMARY KEY (id),
  UNIQUE KEY uq_notifications_dedupe (dedupe_key),
  KEY ix_notifications_queue (status, next_attempt_at),
  KEY ix_notifications_recent (created_at),
  KEY ix_notifications_customer (customer_id),
  KEY ix_notifications_expires (expires_at),
  CONSTRAINT fk_notifications_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE CASCADE
) ENGINE = InnoDB;

-- Sự cố hệ thống: worker dừng, website không mở được, nhà cung cấp AI lỗi liên tục. Mỗi loại một dòng.
CREATE TABLE system_alerts (
  name         VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT 'worker, website, ai:<mã nhà cung cấp>',
  status       ENUM('open', 'closed') NOT NULL DEFAULT 'open',
  title        VARCHAR(200) NOT NULL,
  detail       VARCHAR(1000) NOT NULL,
  opened_at    DATETIME(3) NOT NULL,
  notified_at  DATETIME(3) NULL COMMENT 'Lần gửi email gần nhất, để nhắc lại mỗi ngày khi chưa khắc phục',
  closed_at    DATETIME(3) NULL,
  PRIMARY KEY (name),
  KEY ix_system_alerts_status (status, opened_at)
) ENGINE = InnoDB;
