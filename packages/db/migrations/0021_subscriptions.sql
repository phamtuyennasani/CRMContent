-- Gói dịch vụ có thời hạn (sub) thay cho hạn mức cấp lại theo tháng dương lịch.
-- Chỉ thêm bảng và cột: bản CRM đang chạy vẫn đọc được database trong lúc build bản mới. Các cột daily_limit, monthly_limit,
-- credit_value_vnd của customers và bảng customer_models không còn dùng, giữ lại để quay về bản cũ khi cần.

-- Danh mục gói công ty bán.
CREATE TABLE subscription_plans (
  id                CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name              VARCHAR(120) NOT NULL,
  kind              ENUM('articles', 'credits') NOT NULL,
  days              SMALLINT UNSIGNED NOT NULL COMMENT 'Số ngày sử dụng, mỗi ngày đủ 24 giờ từ lúc đăng ký',
  quantity          INT UNSIGNED NOT NULL COMMENT 'Số bài hoặc số Credit của cả gói',
  daily_limit       INT UNSIGNED NULL COMMENT 'NULL: không giới hạn theo ngày',
  image_limit       INT UNSIGNED NULL COMMENT 'Gói theo số bài: số ảnh của cả gói. 0 là không tạo ảnh, NULL là không giới hạn',
  credit_value_vnd  INT UNSIGNED NULL COMMENT 'Gói theo Credit: giá bán 1 Credit, chỉ để tham khảo',
  max_length        SMALLINT UNSIGNED NULL,
  text_models       JSON NOT NULL COMMENT 'Gói theo số bài: mã model viết bài được dùng',
  image_models      JSON NOT NULL COMMENT 'Gói theo số bài: mã model tạo ảnh được dùng',
  created_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_subscription_plans_name (name),
  CONSTRAINT ck_subscription_plans_limits CHECK (days > 0 AND quantity > 0 AND (daily_limit IS NULL OR daily_limit BETWEEN 1 AND quantity)),
  CONSTRAINT ck_subscription_plans_credit CHECK (kind <> 'credits' OR (credit_value_vnd IS NOT NULL AND credit_value_vnd > 0))
) ENGINE = InnoDB;

-- Mỗi lần đăng ký là một dòng, chép nguyên nội dung gói: sửa hoặc xóa gói trong danh mục không đổi gói khách đã đăng ký.
-- Thời gian các gói của một khách không chồng lên nhau.
CREATE TABLE subscriptions (
  id                CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  customer_id       CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  plan_id           CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  request_id        CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT 'Mã của form, gửi lại không đăng ký trùng',
  name              VARCHAR(120) NOT NULL,
  kind              ENUM('articles', 'credits') NOT NULL,
  days              SMALLINT UNSIGNED NOT NULL,
  quantity          INT UNSIGNED NOT NULL,
  daily_limit       INT UNSIGNED NULL,
  image_limit       INT UNSIGNED NULL,
  credit_value_vnd  INT UNSIGNED NULL,
  max_length        SMALLINT UNSIGNED NULL,
  text_models       JSON NOT NULL,
  image_models      JSON NOT NULL,
  starts_at         DATETIME(3) NOT NULL,
  ends_at           DATETIME(3) NOT NULL COMMENT 'Mốc hết hạn, không gồm thời điểm này',
  stopped_at        DATETIME(3) NULL COMMENT 'Công ty dừng sớm hoặc thay bằng gói khác; ends_at được kéo về lúc dừng',
  auto_renew        TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Hết hạn mà chưa có gói nối tiếp thì tạo chu kỳ mới cùng nội dung',
  renewed_from      CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT 'Chu kỳ do tự gia hạn tạo: id của chu kỳ trước',
  created_by        CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  created_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_subscriptions_request (request_id),
  UNIQUE KEY uq_subscriptions_renewed (renewed_from),
  KEY ix_subscriptions_customer (customer_id, starts_at),
  KEY ix_subscriptions_plan (plan_id, ends_at),
  KEY ix_subscriptions_user (created_by),
  CONSTRAINT fk_subscriptions_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE CASCADE,
  CONSTRAINT fk_subscriptions_plan FOREIGN KEY (plan_id) REFERENCES subscription_plans (id) ON DELETE SET NULL,
  CONSTRAINT fk_subscriptions_user FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT ck_subscriptions_period CHECK (starts_at < ends_at),
  CONSTRAINT ck_subscriptions_limits CHECK (days > 0 AND quantity > 0 AND (daily_limit IS NULL OR daily_limit BETWEEN 1 AND quantity)),
  CONSTRAINT ck_subscriptions_credit CHECK (kind <> 'credits' OR (credit_value_vnd IS NOT NULL AND credit_value_vnd > 0))
) ENGINE = InnoDB;

-- Khoản giữ hoặc khoản đã trừ thuộc lần đăng ký nào. NULL: khoản từ trước khi có gói, hoặc ảnh tính theo tháng của khách không dùng gói.
ALTER TABLE quota_reservations
  ADD COLUMN subscription_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER customer_id,
  ADD KEY ix_quota_subscription (subscription_id, quota_mode, status, quota_day),
  ADD CONSTRAINT fk_quota_subscription FOREIGN KEY (subscription_id) REFERENCES subscriptions (id) ON DELETE SET NULL;

ALTER TABLE customers
  MODIFY COLUMN quota_mode ENUM('articles', 'credits', 'unlimited', 'subscription') NOT NULL DEFAULT 'articles'
    COMMENT 'subscription: theo gói ở bảng subscriptions. unlimited: dùng key của CRM, không giữ hạn mức. articles, credits: chỉ còn ở dữ liệu cũ',
  DROP CHECK ck_customers_service_limits,
  ADD CONSTRAINT ck_customers_service_limits
    CHECK (key_mode = 'own' OR quota_mode IN ('unlimited', 'subscription') OR (daily_limit IS NOT NULL AND monthly_limit IS NOT NULL));

-- Khách đang dùng hạn mức tháng: chuyển thành một gói 30 ngày từ lúc nâng cấp với đúng hạn mức tháng cũ,
-- phần đã dùng trong tháng này vẫn tính. Gói cũ có ngày bắt đầu hoặc hết hạn thì giữ theo ngày đó.
-- Hạn mức cũ tự cấp lại mỗi tháng, nên gói không có ngày hết hạn được bật tự gia hạn để khách không bị ngắt sau 30 ngày.
INSERT INTO subscriptions (id, customer_id, request_id, name, kind, days, quantity, daily_limit, image_limit, credit_value_vnd, max_length,
  text_models, image_models, starts_at, ends_at, auto_renew)
SELECT UUID(), t.id, UUID(), IF(t.quota_mode = 'credits', 'Gói Credit cũ', 'Gói bài viết cũ'), t.quota_mode, 30, GREATEST(t.monthly_limit, 1),
  IF(t.daily_limit BETWEEN 1 AND t.monthly_limit - 1, t.daily_limit, NULL),
  IF(t.quota_mode = 'articles', IF(t.allow_images = 1, t.image_monthly_limit, 0), NULL),
  IF(t.quota_mode = 'credits', t.credit_value_vnd, NULL), t.max_length,
  COALESCE((SELECT JSON_ARRAYAGG(m.code) FROM customer_models cm JOIN ai_models m ON m.code = cm.model_code
    WHERE cm.customer_id = t.id AND m.purpose = 'text' AND t.quota_mode = 'articles'), JSON_ARRAY()),
  COALESCE((SELECT JSON_ARRAYAGG(m.code) FROM customer_models cm JOIN ai_models m ON m.code = cm.model_code
    WHERE cm.customer_id = t.id AND m.purpose = 'image' AND t.quota_mode = 'articles'), JSON_ARRAY()),
  IF(t.new_end <= t.new_start, t.new_end - INTERVAL 30 DAY, t.new_start), t.new_end, IF(t.ends_at IS NULL, 1, 0)
FROM (
  SELECT c.*, IF(c.starts_at > n.at, c.starts_at, n.month_start) AS new_start,
    LEAST(IF(c.starts_at > n.at, c.starts_at, n.at) + INTERVAL 30 DAY, COALESCE(c.ends_at, TIMESTAMP '9999-12-31 00:00:00')) AS new_end
  FROM customers c CROSS JOIN (
    SELECT UTC_TIMESTAMP(3) AS at, CAST(DATE_FORMAT(UTC_TIMESTAMP(3) + INTERVAL 7 HOUR, '%Y-%m-01') AS DATETIME(3)) - INTERVAL 7 HOUR AS month_start
  ) n
  WHERE c.key_mode = 'service' AND c.quota_mode IN ('articles', 'credits')
) t;

UPDATE quota_reservations q
JOIN subscriptions s ON s.customer_id = q.customer_id AND q.quota_mode IN (s.kind, IF(s.kind = 'articles', 'images', s.kind))
SET q.subscription_id = s.id
WHERE q.quota_day >= DATE(s.starts_at + INTERVAL 7 HOUR) AND q.quota_day <= DATE(s.ends_at + INTERVAL 7 HOUR);

-- Số ảnh của gói theo số bài nằm trong gói, nên công tắc cho phép tạo ảnh của khách không còn thay cho "0 ảnh".
UPDATE customers SET allow_images = IF(quota_mode = 'articles', 1, allow_images), quota_mode = 'subscription'
WHERE key_mode = 'service' AND quota_mode IN ('articles', 'credits');
