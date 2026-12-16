-- Giữ ngân sách token trước mỗi lần gọi. Khi có usage, tính theo số token thật.
ALTER TABLE ai_calls
  ADD COLUMN budget_tokens INT UNSIGNED NOT NULL DEFAULT 0 AFTER output_limit,
  ADD KEY ix_ai_calls_provider_window (provider_code, key_mode, requested_at),
  ADD KEY ix_ai_calls_provider_retry (provider_code, key_mode, compatibility_retry_at),
  ADD KEY ix_ai_calls_provider_status (provider_code, key_mode, status);
