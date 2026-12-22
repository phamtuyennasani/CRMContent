-- Giá Credit do công ty đặt cho từng model: Credit cho 1 triệu token (model viết bài) hoặc cho 1 ảnh (model tạo ảnh).
-- Tách khỏi model_prices: bảng đó là chi phí công ty trả nhà cung cấp, tính bằng tiền.
ALTER TABLE ai_models
  ADD COLUMN credit_price DECIMAL(14, 4) NULL COMMENT 'Credit cho 1 triệu token hoặc 1 ảnh; NULL là chưa dùng được với gói Credit' AFTER outline_tokens,
  ADD CONSTRAINT ck_ai_models_credit_price CHECK (credit_price IS NULL OR credit_price > 0);

-- Khoản giữ chốt giá Credit lúc nhận bài, nên đổi giá không ảnh hưởng bài đã nhận.
-- Khoản giữ cũ không có giá Credit vẫn quy đổi theo chi phí đồng và credit_value_vnd.
ALTER TABLE quota_reservations
  ADD COLUMN token_credit_price DECIMAL(14, 4) NULL COMMENT 'Credit cho 1 triệu token, chốt lúc nhận bài' AFTER usd_to_vnd,
  ADD COLUMN image_credit_price DECIMAL(14, 4) NULL COMMENT 'Credit cho 1 ảnh, chốt lúc nhận bài' AFTER token_credit_price,
  ADD COLUMN reported_credits DECIMAL(14, 2) NULL COMMENT 'Số Credit hệ thống tính được khi chuyển sang chờ đối soát' AFTER reported_vnd,
  DROP CHECK ck_quota_credit_terms,
  ADD CONSTRAINT ck_quota_credit_terms CHECK (quota_mode <> 'credits' OR token_credit_price IS NOT NULL OR image_credit_price IS NOT NULL
    OR (credit_value_vnd IS NOT NULL AND credit_value_vnd > 0 AND usd_to_vnd IS NOT NULL AND usd_to_vnd > 0));
