-- Add persistent product thumbnail support to crowd-sourced market_prices
ALTER TABLE market_prices ADD COLUMN image_url TEXT;
