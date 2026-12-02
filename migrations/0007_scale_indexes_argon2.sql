-- Scaling indexes for 50,000+ users, bounded session cleanup, chat threads, marketplace & Argon2id auth
-- Password column upgrades transparently on user login / signup / password reset via PHC $argon2id$v=19$m=4096,t=3,p=1$...

CREATE INDEX IF NOT EXISTS idx_users_pending_admin ON users (pending, admin, approved);
CREATE INDEX IF NOT EXISTS idx_users_email_verified ON users (email, email_verified);
CREATE INDEX IF NOT EXISTS idx_users_msg_visible ON users (pending, approved, msg_visible, username);
CREATE INDEX IF NOT EXISTS idx_sessions_uid ON sessions (uid, expires);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions (expires);
CREATE INDEX IF NOT EXISTS idx_chat_threads_kind_updated ON chat_threads (kind, updated DESC);
CREATE INDEX IF NOT EXISTS idx_events_date_feat ON events (event_date, is_featured DESC);
CREATE INDEX IF NOT EXISTS idx_market_prices_date ON market_prices (date DESC);
CREATE INDEX IF NOT EXISTS idx_vendor_listings_btype ON vendor_listings (business_type, price ASC);
