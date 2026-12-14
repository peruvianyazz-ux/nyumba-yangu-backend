-- 0085_payment_callback_security.sql
-- Additive callback security columns: store SHA-256 hashes of per-payment callback tokens
-- across M-Pesa platform, subscription, public order STK, and Ad Marketplace tables.

ALTER TABLE mpesa_payments ADD COLUMN callback_token_hash TEXT;
ALTER TABLE subscription_payments ADD COLUMN callback_token_hash TEXT;
ALTER TABLE marketplace_orders ADD COLUMN callback_token_hash TEXT;
ALTER TABLE ad_wallet_transactions ADD COLUMN callback_token_hash TEXT;
ALTER TABLE ad_paid_event_promos ADD COLUMN callback_token_hash TEXT;
