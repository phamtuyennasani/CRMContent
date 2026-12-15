-- Mỗi kết nối có key, Base URL và trạng thái độc lập cho một mục đích.
ALTER TABLE ai_providers
  ADD COLUMN purpose ENUM('text', 'image') NOT NULL DEFAULT 'text' AFTER code,
  DROP INDEX uq_ai_providers_name,
  ADD UNIQUE KEY uq_ai_providers_name (purpose, display_name),
  ADD UNIQUE KEY uq_ai_providers_purpose (code, purpose);

START TRANSACTION;

-- Kết nối chỉ có model ảnh giữ nguyên mã. Kết nối chưa chọn model nằm ở nhóm viết bài.
UPDATE ai_providers p
SET p.purpose = 'image'
WHERE EXISTS (SELECT 1 FROM ai_models m WHERE m.provider_code = p.code AND m.purpose = 'image')
  AND NOT EXISTS (SELECT 1 FROM ai_models m WHERE m.provider_code = p.code AND m.purpose = 'text');

-- Tách kết nối dùng chung, giữ nguyên key đã mã hóa và mã của từng model.
INSERT INTO ai_providers
  (code, purpose, display_name, base_url, api_key_encrypted, enabled, max_concurrency,
   requests_per_minute, tokens_per_minute, last_error_code, last_checked_at, created_at)
SELECT UUID(), 'image', p.display_name, p.base_url, p.api_key_encrypted, p.enabled, p.max_concurrency,
       p.requests_per_minute, p.tokens_per_minute, p.last_error_code, p.last_checked_at, p.created_at
FROM ai_providers p
WHERE p.purpose = 'text'
  AND EXISTS (SELECT 1 FROM ai_models m WHERE m.provider_code = p.code AND m.purpose = 'image');

UPDATE ai_models m
JOIN ai_providers p ON p.code = m.provider_code AND p.purpose = 'text'
JOIN ai_providers i ON i.display_name = p.display_name AND i.purpose = 'image'
SET m.provider_code = i.code
WHERE m.purpose = 'image';

UPDATE model_prices mp
JOIN ai_models m ON m.code = mp.model_code AND m.purpose = 'image'
JOIN ai_providers p ON p.code = mp.provider_code AND p.purpose = 'text'
JOIN ai_providers i ON i.code = m.provider_code AND i.display_name = p.display_name
SET mp.provider_code = m.provider_code
WHERE mp.pricing_mode = 'image';

-- Chỉ đổi đích của bài chưa hoàn tất, giữ lịch sử gọi API.
UPDATE jobs j
JOIN ai_models m ON m.code = j.image_model_code AND m.purpose = 'image'
SET j.image_provider_code = m.provider_code
WHERE j.key_mode = 'service' AND j.status IN ('scheduled', 'queued', 'writing')
  AND j.image_provider_code <> m.provider_code;

COMMIT;

ALTER TABLE ai_models
  ADD CONSTRAINT fk_ai_models_provider_purpose FOREIGN KEY (provider_code, purpose)
  REFERENCES ai_providers (code, purpose);
ALTER TABLE ai_models DROP FOREIGN KEY fk_ai_models_provider;
