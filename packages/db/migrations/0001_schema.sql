-- CRM viết bài AI: schema khởi tạo cho MySQL 8.4
--
-- Quy ước
--   * Mọi DATETIME(3) là giờ UTC. Kết nối phải đặt time_zone = '+00:00'.
--   * Id là UUID dạng chuỗi, giữ nguyên giá trị từ hệ thống cũ vì website khách
--     đang lưu job_id, site_id và X-Event-Id.
--   * Mỗi bản bàn giao có database riêng. Chế độ single có đúng một dòng customers, ẩn trên giao diện.
--   * Khóa ngoại kép (customer_id, site_id) ngăn dữ liệu của hai khách hàng tham chiếu chéo.
--   * Cột *_encrypted giữ định dạng AES-256-GCM "nonce.tag.cipher" của hệ thống cũ.
--   * Bảng có expires_at được worker dọn định kỳ. Truy vấn vẫn phải tự kiểm tra expires_at.

SET NAMES utf8mb4 COLLATE utf8mb4_0900_ai_ci;
SET time_zone = '+00:00';
ALTER DATABASE CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- ---------------------------------------------------------------------------
-- 1. Khách hàng và tài khoản
-- ---------------------------------------------------------------------------

CREATE TABLE customers (
  id                CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name              VARCHAR(160) NOT NULL,
  email             VARCHAR(320) NULL,
  phone             VARCHAR(80) NULL,
  notes             TEXT NULL,
  key_mode          ENUM('own', 'service') NOT NULL DEFAULT 'own',
  quota_mode        ENUM('articles', 'credits', 'unlimited') NOT NULL DEFAULT 'articles' COMMENT 'unlimited: dùng key của CRM, không giữ hạn mức',
  credit_value_vnd  INT UNSIGNED NULL,
  daily_limit       INT UNSIGNED NULL,
  monthly_limit     INT UNSIGNED NULL,
  max_length        SMALLINT UNSIGNED NULL,
  allow_images      TINYINT(1) NOT NULL DEFAULT 1 COMMENT 'Được tạo ảnh bằng model của công ty. Chỉ có tác dụng khi đã cài model ảnh',
  starts_at         DATETIME(3) NULL,
  ends_at           DATETIME(3) NULL,
  created_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_customers_list (name, id),
  CONSTRAINT ck_customers_service_limits CHECK (key_mode = 'own' OR quota_mode = 'unlimited' OR (daily_limit IS NOT NULL AND monthly_limit IS NOT NULL)),
  CONSTRAINT ck_customers_credit_value CHECK (quota_mode <> 'credits' OR (credit_value_vnd IS NOT NULL AND credit_value_vnd >= 1)),
  CONSTRAINT ck_customers_period CHECK (starts_at IS NULL OR ends_at IS NULL OR starts_at < ends_at)
) ENGINE = InnoDB;

CREATE TABLE users (
  id                 CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  -- Thiếu role thì MySQL tự lấy giá trị ENUM đầu tiên, nên quyền thấp nhất phải đứng đầu.
  role               ENUM('customer', 'admin') NOT NULL,
  customer_id        CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  username           VARCHAR(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci NOT NULL,
  password_hash      VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  display_name       VARCHAR(120) NOT NULL,
  enabled            TINYINT(1) NOT NULL DEFAULT 1,
  email              VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci NULL,
  email_verified_at  DATETIME(3) NULL,
  email_revision     INT UNSIGNED NOT NULL DEFAULT 0,
  created_at         DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at         DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  -- Email chỉ phải duy nhất khi đã xác minh.
  verified_email     VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci
                     GENERATED ALWAYS AS (IF(email_verified_at IS NULL, NULL, email)) STORED,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_username (username),
  UNIQUE KEY uq_users_verified_email (verified_email),
  UNIQUE KEY uq_users_customer (customer_id),
  CONSTRAINT fk_users_customer FOREIGN KEY (customer_id) REFERENCES customers (id),
  CONSTRAINT ck_users_customer_role CHECK ((role = 'customer') = (customer_id IS NOT NULL))
) ENGINE = InnoDB;

CREATE TABLE sessions (
  id                  CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT 'SHA-256 của token trong cookie',
  user_id             CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  csrf_token          CHAR(43) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  credential_version  CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT 'SHA-256 của password_hash lúc đăng nhập',
  email_revision      INT UNSIGNED NOT NULL,
  remember_me         TINYINT(1) NOT NULL DEFAULT 0,
  idle_timeout_sec    INT UNSIGNED NOT NULL,
  last_active_at      DATETIME(3) NOT NULL,
  expires_at          DATETIME(3) NOT NULL,
  created_at          DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_sessions_user (user_id),
  KEY ix_sessions_expires (expires_at),
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE = InnoDB;

CREATE TABLE trusted_devices (
  id                  CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT 'SHA-256 của token thiết bị trong cookie',
  user_id             CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  label               VARCHAR(160) NOT NULL,
  credential_version  CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  email_revision      INT UNSIGNED NOT NULL,
  last_used_at        DATETIME(3) NOT NULL,
  expires_at          DATETIME(3) NOT NULL,
  created_at          DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_trusted_devices_user (user_id, last_used_at),
  KEY ix_trusted_devices_expires (expires_at),
  CONSTRAINT fk_trusted_devices_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE = InnoDB;

CREATE TABLE otp_challenges (
  id                  CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT 'SHA-256 của challenge_id',
  user_id             CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  purpose             ENUM('login', 'change_email') NOT NULL,
  email               VARCHAR(254) NOT NULL,
  code_hash           CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  current_code_hash   CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT 'Mã gửi tới email cũ khi đổi email',
  credential_version  CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  email_revision      INT UNSIGNED NOT NULL,
  session_id          CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT 'Phiên đang đổi email, hoặc phiên cũ cần thay khi đăng nhập',
  remember_me         TINYINT(1) NOT NULL DEFAULT 0,
  device_label        VARCHAR(160) NULL,
  attempts            TINYINT UNSIGNED NOT NULL DEFAULT 0,
  send_revision       INT UNSIGNED NOT NULL DEFAULT 0,
  last_sent_at        DATETIME(3) NOT NULL,
  expires_at          DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_otp_user_sent (user_id, purpose, last_sent_at),
  KEY ix_otp_expires (expires_at),
  CONSTRAINT fk_otp_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE = InnoDB;

-- Token dùng một lần sau khi nhập lại mật khẩu cho thao tác nhạy cảm.
CREATE TABLE action_tokens (
  id          CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  session_id  CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  action      VARCHAR(120) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  body_hash   CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  expires_at  DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_action_tokens_session (session_id),
  KEY ix_action_tokens_expires (expires_at),
  CONSTRAINT fk_action_tokens_session FOREIGN KEY (session_id) REFERENCES sessions (id) ON DELETE CASCADE
) ENGINE = InnoDB;

-- Đếm lượt đăng nhập, gửi OTP... theo cửa sổ thời gian.
CREATE TABLE attempt_counters (
  id          VARCHAR(191) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  hits        INT UNSIGNED NOT NULL DEFAULT 1,
  expires_at  DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_attempt_counters_expires (expires_at)
) ENGINE = InnoDB;

-- ---------------------------------------------------------------------------
-- 2. Nhà cung cấp AI, model, bảng giá
-- ---------------------------------------------------------------------------

-- Chỉ một loại: API tương thích OpenAI. Thêm nhà cung cấp cần tên, Base URL và key.
CREATE TABLE ai_providers (
  code                 VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT 'Mã nội bộ; nhà cung cấp mới dùng UUID, dữ liệu cũ giữ mã cũ',
  display_name         VARCHAR(160) NOT NULL,
  base_url             VARCHAR(500) NOT NULL,
  api_key_encrypted    TEXT CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  enabled              TINYINT(1) NOT NULL DEFAULT 1,
  max_concurrency      SMALLINT UNSIGNED NOT NULL DEFAULT 10,
  requests_per_minute  INT UNSIGNED NOT NULL DEFAULT 60,
  tokens_per_minute    INT UNSIGNED NOT NULL DEFAULT 120000,
  created_at           DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at           DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (code),
  UNIQUE KEY uq_ai_providers_name (display_name)
) ENGINE = InnoDB;

-- Model lấy từ GET {base_url}/models. Chỉ lưu model người dùng đã chọn.
CREATE TABLE ai_models (
  code            VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL COMMENT 'Mã tự sinh mà CRM, widget và API dùng; hai nhà cung cấp có thể trùng upstream_model',
  provider_code   VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  purpose         ENUM('text', 'image') NOT NULL DEFAULT 'text' COMMENT 'Người dùng chọn, vì /models không cho biết loại',
  upstream_model  VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL COMMENT 'id do /models trả về, gửi nguyên văn khi gọi AI',
  display_name    VARCHAR(160) NOT NULL,
  enabled         TINYINT(1) NOT NULL DEFAULT 1,
  image_size      VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT 'Ví dụ 1536x1024; NULL là để nhà cung cấp tự chọn',
  is_default      TINYINT(1) NOT NULL DEFAULT 0,
  last_seen_at    DATETIME(3) NULL COMMENT 'Lần gần nhất còn thấy trong /models',
  missing_since   DATETIME(3) NULL COMMENT 'Khác NULL: nhà cung cấp không còn liệt kê model này',
  created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  default_for     VARCHAR(8) GENERATED ALWAYS AS (IF(is_default = 1, purpose, NULL)) VIRTUAL,
  PRIMARY KEY (code),
  UNIQUE KEY uq_ai_models_upstream (provider_code, purpose, upstream_model),
  UNIQUE KEY uq_ai_models_default (default_for),
  CONSTRAINT fk_ai_models_provider FOREIGN KEY (provider_code) REFERENCES ai_providers (code)
) ENGINE = InnoDB;

-- Không có khóa ngoại tới ai_models: lịch sử giá còn lại sau khi xóa model.
CREATE TABLE model_prices (
  id             CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  provider_code  VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  model_code     VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  effective_at   DATETIME(3) NOT NULL,
  pricing_mode   ENUM('split', 'total', 'image') NOT NULL COMMENT 'split: giá In và Out riêng; total: một giá cho tổng In + Out; image: giá mỗi ảnh',
  currency       ENUM('VND', 'USD') NOT NULL,
  input_price    DECIMAL(20, 8) UNSIGNED NULL COMMENT 'Trên 1 triệu token, theo currency',
  output_price   DECIMAL(20, 8) UNSIGNED NULL,
  total_price    DECIMAL(20, 8) UNSIGNED NULL,
  image_price    DECIMAL(20, 8) UNSIGNED NULL COMMENT 'Mỗi ảnh, theo currency',
  usd_to_vnd     DECIMAL(18, 6) NOT NULL COMMENT 'Tỷ giá lúc nhập, dùng để quy đổi giữa VND và USD',
  source_url     VARCHAR(2048) NULL,
  created_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_model_prices_current (provider_code, model_code, effective_at DESC, id DESC),
  KEY ix_model_prices_list (effective_at DESC, id DESC),
  CONSTRAINT ck_model_prices_rate CHECK (usd_to_vnd > 0),
  CONSTRAINT ck_model_prices_mode CHECK (
    (pricing_mode = 'split' AND input_price IS NOT NULL AND output_price IS NOT NULL AND total_price IS NULL AND image_price IS NULL)
    OR (pricing_mode = 'total' AND total_price IS NOT NULL AND input_price IS NULL AND output_price IS NULL AND image_price IS NULL)
    OR (pricing_mode = 'image' AND image_price IS NOT NULL AND input_price IS NULL AND output_price IS NULL AND total_price IS NULL)
  )
) ENGINE = InnoDB;

-- Model được phép trong gói theo số bài.
CREATE TABLE customer_models (
  customer_id   CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  model_code    VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  PRIMARY KEY (customer_id, model_code),
  KEY ix_customer_models_model (model_code),
  CONSTRAINT fk_customer_models_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE CASCADE,
  CONSTRAINT fk_customer_models_model FOREIGN KEY (model_code) REFERENCES ai_models (code)
) ENGINE = InnoDB;

-- Key AI riêng của khách, mỗi khách lưu được nhiều key. Đổi key là tạo id mới để quyền của widget mất theo.
CREATE TABLE customer_ai_connections (
  id                    CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  customer_id           CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  purpose               ENUM('text', 'image') NOT NULL DEFAULT 'text',
  name                  VARCHAR(160) NOT NULL,
  base_url              VARCHAR(500) NOT NULL,
  model                 VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  image_size            VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NULL,
  connection_encrypted  TEXT CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  is_default            TINYINT(1) NOT NULL DEFAULT 0,
  created_at            DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  default_for           VARCHAR(45) CHARACTER SET ascii COLLATE ascii_bin
                        GENERATED ALWAYS AS (IF(is_default = 1, CONCAT(customer_id, ':', purpose), NULL)) VIRTUAL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_customer_ai_connections_default (default_for),
  KEY ix_customer_ai_connections_customer (customer_id),
  CONSTRAINT fk_customer_ai_connections_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE CASCADE
) ENGINE = InnoDB;

-- ---------------------------------------------------------------------------
-- 3. Website
-- ---------------------------------------------------------------------------

CREATE TABLE sites (
  id                        CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  customer_id               CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name                      VARCHAR(160) NOT NULL,
  domain                    VARCHAR(253) NOT NULL COMMENT 'host[:port]',
  token_hash                CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  token_prefix              VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NULL,
  signing_public_key        VARCHAR(1024) CHARACTER SET ascii COLLATE ascii_bin NULL,
  webhook_url               VARCHAR(2048) NULL,
  webhook_secret_encrypted  TEXT CHARACTER SET ascii COLLATE ascii_bin NULL,
  catalog_url               VARCHAR(2048) NULL,
  catalog_count             INT UNSIGNED NULL,
  catalog_error             VARCHAR(500) NULL,
  catalog_checked_at        DATETIME(3) NULL,
  catalog_synced_at         DATETIME(3) NULL,
  catalog_lease_token       CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  catalog_lease_expires_at  DATETIME(3) NULL,
  last_used_at              DATETIME(3) NULL,
  created_at                DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at                DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_sites_token_hash (token_hash),
  UNIQUE KEY uq_sites_scope (customer_id, id),
  KEY ix_sites_list (name, id),
  CONSTRAINT fk_sites_customer FOREIGN KEY (customer_id) REFERENCES customers (id)
) ENGINE = InnoDB;

-- Khách cho phép widget của một website dùng key đã lưu. Thay hoặc xóa key là mất quyền.
CREATE TABLE site_widget_keys (
  site_id        CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  id             CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  connection_id  CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (site_id),
  UNIQUE KEY uq_site_widget_keys_id (id),
  KEY ix_site_widget_keys_connection (connection_id),
  CONSTRAINT fk_site_widget_keys_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE,
  CONSTRAINT fk_site_widget_keys_connection FOREIGN KEY (connection_id) REFERENCES customer_ai_connections (id) ON DELETE CASCADE
) ENGINE = InnoDB;

-- Chống dùng lại X-Site-Proof.
CREATE TABLE site_request_nonces (
  id          CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  expires_at  DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_site_request_nonces_expires (expires_at)
) ENGINE = InnoDB;

-- Danh mục trang đã xuất bản, dùng để chọn liên kết nội bộ.
CREATE TABLE site_contents (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  site_id       CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  external_id   VARCHAR(160) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  url           VARCHAR(2048) NOT NULL,
  url_hash      BINARY(32) GENERATED ALWAYS AS (UNHEX(SHA2(url, 256))) STORED,
  title         VARCHAR(300) NOT NULL,
  summary       VARCHAR(1200) NOT NULL DEFAULT '',
  categories    JSON NOT NULL,
  search_terms  JSON NOT NULL COMMENT 'Từ đã bỏ dấu; mỗi từ tối đa 64 ký tự',
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_site_contents_external (site_id, external_id),
  UNIQUE KEY uq_site_contents_url (site_id, url_hash),
  KEY ix_site_contents_terms (site_id, (CAST(search_terms AS CHAR(64) ARRAY))),
  CONSTRAINT fk_site_contents_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE = InnoDB;

-- ---------------------------------------------------------------------------
-- 4. Bài viết
-- ---------------------------------------------------------------------------

CREATE TABLE article_groups (
  id               CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  customer_id      CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  site_id          CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  article_ref      VARCHAR(160) CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT 'Mã bài do website gửi',
  original_locale  VARCHAR(35) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'vi',
  original_job_id  CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  created_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_article_groups_ref (site_id, article_ref),
  UNIQUE KEY uq_article_groups_scope (customer_id, site_id, id),
  KEY ix_article_groups_list (updated_at DESC, id DESC),
  CONSTRAINT fk_article_groups_site FOREIGN KEY (customer_id, site_id) REFERENCES sites (customer_id, id)
) ENGINE = InnoDB;

-- Chỉ chứa dữ liệu nhẹ để danh sách và hàng đợi đọc nhanh. Nội dung nằm ở job_inputs, job_progress, articles.
CREATE TABLE jobs (
  id                       CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  customer_id              CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  site_id                  CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  group_id                 CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  client_request_id        VARCHAR(160) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT 'Idempotency-Key',
  request_hash             CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  mode                     ENUM('scheduled', 'preview', 'rewrite') NOT NULL,
  widget_origin            VARCHAR(300) NULL,
  source_job_id            CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT 'Bài nguồn khi viết lại',
  retry_of_job_id          CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  translation_of_job_id    CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  is_translation           TINYINT(1) NOT NULL DEFAULT 0,
  locale                   VARCHAR(35) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'vi',
  version                  INT UNSIGNED NOT NULL DEFAULT 1 COMMENT 'ETag khi sửa lịch',

  keyword                  VARCHAR(500) NOT NULL,
  tone                     VARCHAR(240) NOT NULL,
  style                    VARCHAR(500) NOT NULL,
  target_words             SMALLINT UNSIGNED NOT NULL,
  use_research             TINYINT(1) NOT NULL DEFAULT 1,
  provider_code            VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  model_code               VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  key_mode                 ENUM('own', 'service') NOT NULL,
  quota_mode               ENUM('articles', 'credits', 'unlimited') NULL COMMENT 'NULL khi dùng key riêng',
  connection_encrypted     TEXT CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT 'Key riêng; xóa khi bài kết thúc',
  generate_images          TINYINT(1) NOT NULL DEFAULT 0,
  image_provider_code      VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  image_model_code         VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  image_connection_encrypted TEXT CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT 'Key tạo ảnh riêng; xóa khi bài kết thúc',

  status                   ENUM('scheduled', 'queued', 'writing', 'ready', 'failed', 'canceled') NOT NULL,
  writing_stage            ENUM('research', 'outline', 'draft', 'seo_check', 'seo_repair', 'images') NULL,
  auto_deliver             TINYINT(1) NOT NULL COMMENT 'Tự gửi webhook khi viết xong; không có giá trị mặc định để mã luôn phải chọn rõ',
  available_at             DATETIME(3) NOT NULL COMMENT 'Thời điểm sớm nhất worker được nhận',
  scheduled_at             DATETIME(3) NULL,
  publish_at               DATETIME(3) NULL COMMENT 'Có giá trị khi hẹn giờ đăng hoặc đã bấm Gửi bài',
  publication_canceled_at  DATETIME(3) NULL,
  attempt_count            TINYINT UNSIGNED NOT NULL DEFAULT 0,
  lease_token              CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  lease_expires_at         DATETIME(3) NULL,
  error_code               VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NULL,
  error_message            VARCHAR(1000) NULL,
  retention_checked_at     DATETIME(3) NULL,
  started_at               DATETIME(3) NULL,
  completed_at             DATETIME(3) NULL,
  created_at               DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at               DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),

  PRIMARY KEY (id),
  UNIQUE KEY uq_jobs_request (site_id, client_request_id),
  KEY ix_jobs_scope (customer_id, site_id, group_id),
  KEY ix_jobs_queue (status, available_at, id),
  KEY ix_jobs_lease (status, lease_expires_at),
  KEY ix_jobs_list (created_at DESC, id DESC),
  KEY ix_jobs_list_status (status, created_at DESC, id DESC),
  KEY ix_jobs_completed (status, completed_at, id),
  KEY ix_jobs_schedule (scheduled_at, status),
  KEY ix_jobs_customer (customer_id, status, created_at DESC, id DESC),
  KEY ix_jobs_site_completed (site_id, status, completed_at DESC, id DESC),
  KEY ix_jobs_site_scheduled (site_id, scheduled_at, id),
  KEY ix_jobs_group (group_id, created_at),
  KEY ix_jobs_source (source_job_id),
  KEY ix_jobs_retry (retry_of_job_id),
  KEY ix_jobs_translation (translation_of_job_id),
  CONSTRAINT fk_jobs_group FOREIGN KEY (customer_id, site_id, group_id) REFERENCES article_groups (customer_id, site_id, id),
  CONSTRAINT fk_jobs_source FOREIGN KEY (source_job_id) REFERENCES jobs (id) ON DELETE SET NULL,
  CONSTRAINT fk_jobs_retry FOREIGN KEY (retry_of_job_id) REFERENCES jobs (id) ON DELETE SET NULL,
  -- Không cho xóa bản gốc khi còn bản dịch, kể cả khi dọn dữ liệu tự động.
  CONSTRAINT fk_jobs_translation FOREIGN KEY (translation_of_job_id) REFERENCES jobs (id),
  CONSTRAINT ck_jobs_quota_mode CHECK ((key_mode = 'service') = (quota_mode IS NOT NULL)),
  CONSTRAINT ck_jobs_images CHECK (generate_images = 0 OR (image_provider_code IS NOT NULL AND image_model_code IS NOT NULL)),
  CONSTRAINT ck_jobs_lease CHECK ((status = 'writing') = (lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)),
  CONSTRAINT ck_jobs_scheduled CHECK (mode <> 'scheduled' OR scheduled_at IS NOT NULL)
) ENGINE = InnoDB;

ALTER TABLE article_groups
  ADD KEY ix_article_groups_original (original_job_id),
  ADD CONSTRAINT fk_article_groups_original FOREIGN KEY (original_job_id) REFERENCES jobs (id) ON DELETE SET NULL;

CREATE TABLE job_inputs (
  job_id               CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  instructions         TEXT NULL,
  languages            JSON NULL,
  translation_source   JSON NULL COMMENT 'Bản gốc đã duyệt trên website, dùng để dịch',
  keyword_brief        JSON NULL,
  exclude_content_ids  JSON NOT NULL,
  PRIMARY KEY (job_id),
  CONSTRAINT fk_job_inputs_job FOREIGN KEY (job_id) REFERENCES jobs (id) ON DELETE CASCADE
) ENGINE = InnoDB;

-- Kết quả từng bước. Lần thử sau dùng lại thay vì gọi AI từ đầu.
CREATE TABLE job_progress (
  job_id           CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  research_review  JSON NULL,
  outline          JSON NULL,
  updated_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (job_id),
  CONSTRAINT fk_job_progress_job FOREIGN KEY (job_id) REFERENCES jobs (id) ON DELETE CASCADE
) ENGINE = InnoDB;

-- Bản nháp khi job đang writing, bài hoàn tất khi job ready.
CREATE TABLE articles (
  job_id                CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  title                 VARCHAR(350) NOT NULL,
  seo_title             VARCHAR(350) NULL,
  content               MEDIUMTEXT NOT NULL,
  slug                  VARCHAR(350) NOT NULL,
  summary               VARCHAR(1000) NOT NULL COMMENT 'Trường Desc trong API',
  description           VARCHAR(1000) NOT NULL COMMENT 'Mô tả SEO',
  keywords              JSON NOT NULL,
  focus_keyword         VARCHAR(500) NULL,
  seo_score             TINYINT UNSIGNED NULL,
  seo_report            JSON NULL,
  seo_repair_status     ENUM('not_needed', 'applied', 'kept_draft', 'skipped') NULL,
  internal_link_report  JSON NULL,
  updated_at            DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (job_id),
  CONSTRAINT fk_articles_job FOREIGN KEY (job_id) REFERENCES jobs (id) ON DELETE CASCADE
) ENGINE = InnoDB;

-- File ảnh nằm trên đĩa (MEDIA_DIR), phát công khai tại /media/<id>.webp.
-- Bản dịch và bản viết lại có thể dùng chung một file.
CREATE TABLE media_files (
  id            CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  file_path     VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  mime_type     VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'image/webp',
  width         SMALLINT UNSIGNED NOT NULL,
  height        SMALLINT UNSIGNED NOT NULL,
  byte_size     INT UNSIGNED NOT NULL,
  delivered_at  DATETIME(3) NULL COMMENT 'Khác NULL: website có thể đang dùng link này, không tự xóa file',
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_media_files_path (file_path),
  KEY ix_media_files_cleanup (delivered_at, created_at)
) ENGINE = InnoDB;

-- Mỗi bài có tối đa 3 ảnh: slot 0 là ảnh đại diện, slot 1 và 2 nằm trong bài.
-- Writer tạo ảnh pending trong lúc viết. Ảnh queued là yêu cầu tạo lại, worker nhận riêng.
CREATE TABLE article_images (
  id                CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  job_id            CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  slot              TINYINT UNSIGNED NOT NULL,
  section_index     TINYINT UNSIGNED NULL COMMENT 'Phần trong dàn ý, tính từ 1; NULL với ảnh đại diện',
  prompt            TEXT NOT NULL,
  alt               VARCHAR(300) NOT NULL,
  caption           VARCHAR(300) NULL,
  status            ENUM('pending', 'queued', 'generating', 'ready', 'failed', 'removed') NOT NULL DEFAULT 'pending',
  media_id          CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT 'Khi tạo lại, giữ ảnh cũ cho tới khi có ảnh mới',
  attempt_count     TINYINT UNSIGNED NOT NULL DEFAULT 0,
  regenerate_count  TINYINT UNSIGNED NOT NULL DEFAULT 0,
  available_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  lease_token       CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  lease_expires_at  DATETIME(3) NULL,
  error_code        VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NULL,
  error_message     VARCHAR(1000) NULL,
  created_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_article_images_slot (job_id, slot),
  KEY ix_article_images_queue (status, available_at, id),
  KEY ix_article_images_media (media_id),
  CONSTRAINT fk_article_images_job FOREIGN KEY (job_id) REFERENCES jobs (id) ON DELETE CASCADE,
  CONSTRAINT fk_article_images_media FOREIGN KEY (media_id) REFERENCES media_files (id),
  CONSTRAINT ck_article_images_slot CHECK (slot <= 2 AND (slot = 0) = (section_index IS NULL)),
  CONSTRAINT ck_article_images_ready CHECK (status <> 'ready' OR media_id IS NOT NULL),
  CONSTRAINT ck_article_images_lease CHECK ((status = 'generating') = (lease_token IS NOT NULL AND lease_expires_at IS NOT NULL))
) ENGINE = InnoDB;

-- ---------------------------------------------------------------------------
-- 5. Hạn mức và chi phí AI
-- ---------------------------------------------------------------------------

-- Không có khóa ngoại tới jobs: hạn mức đã dùng phải còn sau khi xóa bài.
CREATE TABLE quota_reservations (
  id                CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  customer_id       CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  job_id            CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  charge_key        VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'article' COMMENT 'article, hoặc image:<uuid> cho mỗi lần tạo lại ảnh',
  quota_mode        ENUM('articles', 'credits') NOT NULL,
  quota_day         DATE NOT NULL COMMENT 'Ngày theo giờ Việt Nam của giờ hẹn',
  status            ENUM('reserved', 'used', 'released') NOT NULL DEFAULT 'reserved',
  amount            DECIMAL(14, 2) NOT NULL DEFAULT 1,
  held_amount       DECIMAL(14, 2) NULL,
  credit_value_vnd  INT UNSIGNED NULL,
  usd_to_vnd        DECIMAL(18, 6) NULL COMMENT 'Tỷ giá chốt lúc nhận bài',
  daily_limit       INT UNSIGNED NULL,
  monthly_limit     INT UNSIGNED NULL,
  pending_reason    ENUM('missing_usage', 'over_budget') NULL COMMENT 'Khác NULL là chờ đối soát',
  reported_vnd      DECIMAL(24, 8) NULL,
  actual_vnd        DECIMAL(24, 8) NULL,
  waived_credits    DECIMAL(14, 2) NULL COMMENT 'Chỉ có ở dữ liệu cũ',
  reconciled        TINYINT(1) NOT NULL DEFAULT 0,
  settled_at        DATETIME(3) NULL,
  created_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_quota_job (job_id, charge_key),
  KEY ix_quota_period (customer_id, quota_mode, quota_day, status, amount),
  KEY ix_quota_pending (pending_reason),
  CONSTRAINT fk_quota_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE CASCADE,
  CONSTRAINT ck_quota_credit_terms CHECK (quota_mode = 'articles' OR (credit_value_vnd IS NOT NULL AND credit_value_vnd > 0 AND usd_to_vnd IS NOT NULL AND usd_to_vnd > 0)),
  CONSTRAINT ck_quota_pending CHECK (pending_reason IS NULL OR status = 'reserved')
) ENGINE = InnoDB;

-- Gộp lần gọi AI của bài viết và của phân tích từ khóa.
-- Xóa bài chỉ bỏ liên kết, chi phí vẫn còn trong báo cáo.
CREATE TABLE ai_calls (
  id                     CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  customer_id            CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  site_id                CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  job_id                 CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  analysis_id            CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  stage                  ENUM('outline', 'draft', 'seo_repair', 'keyword', 'image') NOT NULL,
  charge_key             VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'article' COMMENT 'Khớp với quota_reservations.charge_key',
  status                 ENUM('running', 'succeeded', 'failed', 'abandoned') NOT NULL DEFAULT 'running',
  key_mode               ENUM('own', 'service') NOT NULL,
  provider_code          VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  model_code             VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  lease_token            CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  provider_response_id   VARCHAR(255) NULL,
  input_tokens           INT UNSIGNED NULL,
  output_tokens          INT UNSIGNED NULL,
  token_usage            JSON NULL,
  generation             JSON NULL,
  output_limit           INT UNSIGNED NULL,
  price_id               CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  pricing_snapshot       JSON NULL,
  credit_ceiling_usd     DECIMAL(20, 12) NULL COMMENT 'Trần chi phí được duyệt trước khi gọi',
  cost_usd               DECIMAL(20, 12) NULL COMMENT 'NULL là chưa đủ dữ liệu, không phải 0',
  cost_source            ENUM('provider', 'estimated', 'pending') NULL,
  compatibility_retry_at DATETIME(3) NULL,
  error_code             VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NULL,
  error_message          VARCHAR(1000) NULL,
  requested_at           DATETIME(3) NOT NULL,
  finished_at            DATETIME(3) NULL,
  PRIMARY KEY (id),
  KEY ix_ai_calls_job (job_id, requested_at),
  KEY ix_ai_calls_analysis (analysis_id),
  KEY ix_ai_calls_report (requested_at, key_mode, cost_usd),
  KEY ix_ai_calls_customer (customer_id, requested_at),
  KEY ix_ai_calls_unpriced (cost_source, requested_at),
  CONSTRAINT fk_ai_calls_job FOREIGN KEY (job_id) REFERENCES jobs (id) ON DELETE SET NULL,
  -- Viết bằng key riêng của khách thì không tính giá.
  CONSTRAINT ck_ai_calls_own_key CHECK (key_mode = 'service' OR (price_id IS NULL AND pricing_snapshot IS NULL AND cost_usd IS NULL AND cost_source IS NULL))
) ENGINE = InnoDB;

-- ---------------------------------------------------------------------------
-- 6. Giao bài
-- ---------------------------------------------------------------------------

CREATE TABLE deliveries (
  id                CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT 'X-Event-Id, giữ nguyên qua mọi lần gửi',
  job_id            CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  event             ENUM('article.ready', 'article.failed') NOT NULL,
  status            ENUM('pending', 'sending', 'delivered', 'failed') NOT NULL DEFAULT 'pending',
  next_attempt_at   DATETIME(3) NULL,
  attempt_count     TINYINT UNSIGNED NOT NULL DEFAULT 0,
  lease_token       CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  lease_expires_at  DATETIME(3) NULL,
  http_status       SMALLINT UNSIGNED NULL,
  error_message     VARCHAR(1000) NULL,
  id_post           JSON NULL COMMENT 'Số hoặc chuỗi, đúng kiểu website đã trả',
  acknowledged_at   DATETIME(3) NULL,
  delivered_at      DATETIME(3) NULL,
  created_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_deliveries_event (job_id, event),
  KEY ix_deliveries_queue (status, next_attempt_at, id),
  KEY ix_deliveries_lease (status, lease_expires_at),
  KEY ix_deliveries_list (created_at DESC, id DESC),
  KEY ix_deliveries_list_status (status, updated_at DESC, id DESC),
  KEY ix_deliveries_delivered (event, delivered_at),
  CONSTRAINT fk_deliveries_job FOREIGN KEY (job_id) REFERENCES jobs (id) ON DELETE CASCADE,
  CONSTRAINT ck_deliveries_lease CHECK ((status = 'sending') = (lease_token IS NOT NULL AND lease_expires_at IS NOT NULL))
) ENGINE = InnoDB;

CREATE TABLE delivery_attempts (
  id               CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  delivery_id      CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  attempted_at     DATETIME(3) NOT NULL,
  finished_at      DATETIME(3) NULL,
  http_status      SMALLINT UNSIGNED NULL,
  error_message    VARCHAR(1000) NULL,
  id_post          JSON NULL,
  acknowledged_at  DATETIME(3) NULL,
  PRIMARY KEY (id),
  KEY ix_delivery_attempts_delivery (delivery_id, attempted_at),
  CONSTRAINT fk_delivery_attempts_delivery FOREIGN KEY (delivery_id) REFERENCES deliveries (id) ON DELETE CASCADE
) ENGINE = InnoDB;

-- ---------------------------------------------------------------------------
-- 7. Phân tích từ khóa
-- ---------------------------------------------------------------------------

CREATE TABLE keyword_analyses (
  id                 CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  customer_id        CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  site_id            CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  client_request_id  CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  request_hash       CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  cache_key          CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  seed               VARCHAR(80) NOT NULL,
  input              JSON NOT NULL,
  status             ENUM('queued', 'running', 'ready', 'partial', 'failed', 'canceled') NOT NULL DEFAULT 'queued',
  stage              ENUM('source', 'ai', 'done') NOT NULL DEFAULT 'source',
  result             JSON NULL,
  suggestions        JSON NULL,
  ai_called          TINYINT(1) NOT NULL DEFAULT 0,
  ai_note            VARCHAR(1000) NULL,
  error_message      VARCHAR(1000) NULL,
  source_cost        ENUM('free', 'subscription') NOT NULL DEFAULT 'free',
  available_at       DATETIME(3) NOT NULL,
  lease_token        CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  lease_expires_at   DATETIME(3) NULL,
  completed_at       DATETIME(3) NULL,
  created_at         DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  -- Chỉ một lượt đang chạy cho cùng tiêu chí.
  active_cache_key   CHAR(64) CHARACTER SET ascii COLLATE ascii_bin
                     GENERATED ALWAYS AS (IF(status IN ('queued', 'running'), cache_key, NULL)) STORED,
  PRIMARY KEY (id),
  UNIQUE KEY uq_keyword_request (site_id, client_request_id),
  UNIQUE KEY uq_keyword_active (active_cache_key),
  KEY ix_keyword_scope (customer_id, site_id),
  KEY ix_keyword_cache (cache_key, created_at DESC),
  KEY ix_keyword_history (site_id, created_at DESC),
  KEY ix_keyword_queue (status, available_at),
  CONSTRAINT fk_keyword_site FOREIGN KEY (customer_id, site_id) REFERENCES sites (customer_id, id) ON DELETE CASCADE
) ENGINE = InnoDB;

ALTER TABLE ai_calls
  ADD CONSTRAINT fk_ai_calls_analysis FOREIGN KEY (analysis_id) REFERENCES keyword_analyses (id) ON DELETE SET NULL;

-- Không có khóa ngoại tới keyword_analyses: lượt đã dùng phải còn sau khi xóa website.
CREATE TABLE keyword_quota (
  analysis_id   CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  customer_id   CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  quota_day     DATE NOT NULL,
  status        ENUM('reserved', 'used', 'released') NOT NULL DEFAULT 'reserved',
  PRIMARY KEY (analysis_id),
  KEY ix_keyword_quota_period (customer_id, quota_day, status),
  CONSTRAINT fk_keyword_quota_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE CASCADE
) ENGINE = InnoDB;

-- ---------------------------------------------------------------------------
-- 8. Cài đặt và vận hành
-- ---------------------------------------------------------------------------

CREATE TABLE settings (
  section           ENUM('runtime', 'smtp', 'keywords') NOT NULL,
  revision          INT UNSIGNED NOT NULL DEFAULT 1 COMMENT 'Chống hai người ghi đè nhau',
  settings          JSON NOT NULL,
  secret_encrypted  TEXT CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT 'Mật khẩu SMTP hoặc API key từ khóa',
  policy_at         DATETIME(3) NULL COMMENT 'Lần đổi thời gian lưu dữ liệu gần nhất',
  updated_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (section)
) ENGINE = InnoDB;

-- Cửa sổ giới hạn gọi AI và nguồn từ khóa, dùng chung giữa các worker.
-- scope ví dụ: ai:<mã nhà cung cấp>, ai:own:<hash kết nối>, keyword:guest
CREATE TABLE rate_windows (
  scope          VARCHAR(191) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  state          JSON NOT NULL,
  blocked_until  DATETIME(3) NULL,
  updated_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (scope),
  KEY ix_rate_windows_updated (updated_at)
) ENGINE = InnoDB;

CREATE TABLE worker_heartbeats (
  id               CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  worker_role      ENUM('writer', 'webhook', 'keyword') NOT NULL,
  concurrency      SMALLINT UNSIGNED NOT NULL,
  active_tasks     SMALLINT UNSIGNED NOT NULL,
  accepting_work   TINYINT(1) NOT NULL,
  last_claim_at    DATETIME(3) NULL COMMENT 'Vòng nhận việc chạy gần nhất, để phát hiện worker bị treo',
  heartbeat_at     DATETIME(3) NOT NULL,
  expires_at       DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_worker_heartbeats_expires (expires_at)
) ENGINE = InnoDB;

-- Khóa cho việc định kỳ: dọn dữ liệu, đồng bộ giá.
CREATE TABLE maintenance_locks (
  name              VARCHAR(120) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  lease_token       CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  lease_expires_at  DATETIME(3) NULL,
  next_run_at       DATETIME(3) NOT NULL,
  PRIMARY KEY (name)
) ENGINE = InnoDB;

-- Thay cho change stream của MongoDB. Chỉ báo "có thay đổi", giao diện tự tải lại dữ liệu.
CREATE TABLE realtime_events (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  customer_id   CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  topic         ENUM('job', 'delivery', 'keyword') NOT NULL,
  entity_id     CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_realtime_events_created (created_at)
) ENGINE = InnoDB;

-- Giá trị kiểm tra ENCRYPTION_KEY và thông tin hệ thống.
CREATE TABLE system_meta (
  name        VARCHAR(120) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  content     TEXT NOT NULL,
  updated_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (name)
) ENGINE = InnoDB;
