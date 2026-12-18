-- Logo hoặc khung đóng lên ảnh của từng website. CRM ghép khi lưu ảnh, model ảnh không vẽ logo.
-- Tệp đã được chuẩn hóa thành PNG khi tải lên: logo tối đa 600 px mỗi cạnh, khung đúng 1024 x 576.
CREATE TABLE site_image_overlays (
  site_id       CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  cover_mode    ENUM('none', 'logo', 'frame') NOT NULL DEFAULT 'none' COMMENT 'Lớp phủ cho ảnh đại diện',
  inline_mode   ENUM('none', 'logo', 'frame') NOT NULL DEFAULT 'none' COMMENT 'Lớp phủ cho ảnh trong bài',
  logo          MEDIUMBLOB NULL,
  frame         MEDIUMBLOB NULL,
  frame_window  JSON NULL COMMENT 'Vùng hiện ảnh của khung theo pixel trên khung 1024 x 576: left, top, width, height',
  updated_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (site_id),
  CONSTRAINT fk_site_image_overlays_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE,
  CONSTRAINT ck_site_image_overlays_logo CHECK (logo IS NOT NULL OR (cover_mode <> 'logo' AND inline_mode <> 'logo')),
  CONSTRAINT ck_site_image_overlays_frame CHECK ((frame IS NULL) = (frame_window IS NULL) AND (frame IS NOT NULL OR (cover_mode <> 'frame' AND inline_mode <> 'frame')))
) ENGINE = InnoDB;

-- Bản chưa đóng logo/khung, để đóng lại khi website đổi logo mà không phải tạo ảnh mới.
-- Tệp này không phát qua /media. NULL: file_path chính là bản gốc.
ALTER TABLE media_files
  ADD COLUMN original_path VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT 'Bản chưa đóng logo/khung; NULL: file_path là bản gốc' AFTER file_path;
