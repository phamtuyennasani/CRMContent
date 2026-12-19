-- NULL giữ cách đặt logo mặc định của các website đã có.
ALTER TABLE site_image_overlays
  ADD COLUMN logo_layout JSON NULL COMMENT 'Vị trí và cạnh dài logo trên ảnh mẫu 1024 x 576: left, top, size' AFTER logo;
