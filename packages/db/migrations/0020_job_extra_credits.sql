-- Người viết chọn theo từng bài: có lấy Credit mua thêm khi Credit của gói không đủ hay không. Mặc định có, như trước đây.
-- Đổi giờ hẹn, tạo lại ảnh và đối soát của bài theo đúng lựa chọn này.
ALTER TABLE jobs
  ADD COLUMN use_extra_credits TINYINT(1) NOT NULL DEFAULT 1 COMMENT '0: chỉ dùng Credit của gói, không lấy Credit mua thêm' AFTER quota_mode;
