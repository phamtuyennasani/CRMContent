-- Lựa chọn trong jobs cho phép tối đa 5 ảnh nội dung ngoài ảnh đại diện.
ALTER TABLE article_images
  DROP CHECK ck_article_images_slot,
  ADD CONSTRAINT ck_article_images_position CHECK (slot <= 5 AND (slot = 0) = (section_index IS NULL));

-- Không cấp mã sự kiện mới cho bài đã mất lịch sử gửi. Kể cả lịch API không có PublishAt.
ALTER TABLE jobs ADD COLUMN delivery_history_removed_at DATETIME(3) NULL AFTER publication_canceled_at;
UPDATE jobs j
  SET j.delivery_history_removed_at = CURRENT_TIMESTAMP(3), j.updated_at = j.updated_at
  WHERE j.status = 'ready' AND (j.auto_deliver = 1 OR j.publish_at IS NOT NULL)
    AND j.publication_canceled_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM deliveries d WHERE d.job_id = j.id AND d.event = 'article.ready');

-- Worker hiện chỉ giao article.ready. Không để thông báo lỗi cũ chờ vô thời hạn.
UPDATE deliveries SET status = 'failed', next_attempt_at = NULL, error_message = 'Đã ngừng gửi thông báo bài lỗi.'
  WHERE event = 'article.failed' AND status = 'pending';

-- Mỗi lần dùng lại kết quả cũng phải nhớ mã yêu cầu. Xóa cùng lượt phân tích, không xóa hạn mức.
ALTER TABLE keyword_analyses ADD UNIQUE KEY uq_keyword_site_analysis (site_id, id);
CREATE TABLE keyword_requests (
  site_id            CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  client_request_id  CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  request_hash       CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  analysis_id        CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  PRIMARY KEY (site_id, client_request_id),
  CONSTRAINT fk_keyword_request_analysis FOREIGN KEY (site_id, analysis_id)
    REFERENCES keyword_analyses (site_id, id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;
INSERT INTO keyword_requests (site_id, client_request_id, request_hash, analysis_id)
  SELECT site_id, client_request_id, request_hash, id FROM keyword_analyses;
