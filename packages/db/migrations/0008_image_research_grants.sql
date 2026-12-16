-- Quyền tạo ảnh và tìm kiếm web của khách (chế độ company):
-- số ảnh/tháng tạo bằng API của công ty (gói không phải Credit), được dùng API tìm kiếm của công ty,
-- và API key Tavily/Brave riêng của khách.
ALTER TABLE customers
  ADD COLUMN image_monthly_limit INT UNSIGNED NULL COMMENT 'Số ảnh mỗi tháng bằng API của công ty khi allow_images. NULL: không giới hạn. Gói Credit trừ Credit theo giá ảnh' AFTER allow_images,
  ADD COLUMN allow_research TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Được dùng API tìm kiếm của công ty' AFTER image_monthly_limit,
  ADD COLUMN research_keys_encrypted TEXT NULL COMMENT 'API key Tavily/Brave riêng của khách, mã hóa' AFTER allow_research;

-- Hạn mức ảnh giữ theo số ảnh (charge_key "images" hoặc "image:<id>:<lần>").
ALTER TABLE quota_reservations
  DROP CHECK ck_quota_credit_terms,
  MODIFY quota_mode ENUM('articles', 'credits', 'images') NOT NULL,
  ADD CONSTRAINT ck_quota_credit_terms CHECK (quota_mode <> 'credits' OR (credit_value_vnd IS NOT NULL AND credit_value_vnd > 0 AND usd_to_vnd IS NOT NULL AND usd_to_vnd > 0));
