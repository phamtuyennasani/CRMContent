-- Khách bấm "Dừng viết" khi bài đang viết: ghi yêu cầu, worker thấy thì dừng, chốt chi phí và chuyển bài sang Đã hủy.
ALTER TABLE jobs
  ADD COLUMN cancel_requested_at DATETIME(3) NULL COMMENT 'Yêu cầu dừng bài đang viết' AFTER publication_canceled_at;
