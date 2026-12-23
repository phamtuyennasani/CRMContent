-- Sửa bài trong CRM: mỗi lần lưu giữ lại bản trước đó để khôi phục. Bản cũ nhất là bài AI viết.
CREATE TABLE article_revisions (
  id           CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  job_id       CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  title        VARCHAR(350) NOT NULL,
  seo_title    VARCHAR(350) NULL,
  content      MEDIUMTEXT NOT NULL,
  slug         VARCHAR(350) NOT NULL,
  summary      VARCHAR(1000) NOT NULL,
  description  VARCHAR(1000) NOT NULL,
  keywords     JSON NOT NULL,
  created_by   CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT 'Người bấm lưu, thay bản này bằng bản mới',
  created_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_article_revisions_job (job_id, created_at, id),
  KEY ix_article_revisions_user (created_by),
  CONSTRAINT fk_article_revisions_job FOREIGN KEY (job_id) REFERENCES jobs (id) ON DELETE CASCADE,
  CONSTRAINT fk_article_revisions_user FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE = InnoDB;

-- id_post giữ mã bài trên website cả khi lịch sử giao đã bị dọn, để bản làm mới và bản sửa ghi đè đúng bài đó.
ALTER TABLE articles
  ADD COLUMN edited_at DATETIME(3) NULL COMMENT 'Lần sửa tay gần nhất trong CRM',
  ADD COLUMN id_post JSON NULL COMMENT 'Mã bài trên website, đúng kiểu website đã trả';

UPDATE articles a
  JOIN deliveries d ON d.job_id = a.job_id AND d.event = 'article.ready' AND d.status = 'delivered'
  SET a.id_post = d.id_post, a.updated_at = a.updated_at
  WHERE d.id_post IS NOT NULL;

-- Làm mới bài cũ: bài mới cập nhật bài nguồn thay vì viết lại, và có thể ghi đè bài đã đăng.
ALTER TABLE job_inputs
  ADD COLUMN refresh TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Làm mới bài nguồn: giữ chủ đề, đề mục còn đúng và đường dẫn',
  ADD COLUMN update_id_post JSON NULL COMMENT 'Mã bài trên website sẽ được ghi đè khi gửi';

-- Lượt gửi có target_id_post được gửi dưới dạng article.updated: website ghi đè bài đó, không tạo bài mới.
-- article.updated: gửi lại bài đã có trên website sau khi sửa trong CRM. Mỗi bài giữ một lượt gần nhất.
ALTER TABLE deliveries
  MODIFY COLUMN event ENUM('article.ready', 'article.failed', 'article.updated') NOT NULL,
  ADD COLUMN target_id_post JSON NULL COMMENT 'Mã bài trên website cần ghi đè' AFTER id_post;
