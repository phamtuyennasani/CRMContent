-- Giữ nguyên các lựa chọn cũ. Chỉ cho phép dùng cả hai lớp khi đã có cả hai tệp.
ALTER TABLE site_image_overlays
  MODIFY cover_mode ENUM('none', 'logo', 'frame', 'both') NOT NULL DEFAULT 'none' COMMENT 'Lớp phủ cho ảnh đại diện',
  MODIFY inline_mode ENUM('none', 'logo', 'frame', 'both') NOT NULL DEFAULT 'none' COMMENT 'Lớp phủ cho ảnh trong bài',
  ADD CONSTRAINT ck_site_image_overlays_both CHECK (
    (cover_mode <> 'both' AND inline_mode <> 'both') OR (logo IS NOT NULL AND frame IS NOT NULL)
  );
