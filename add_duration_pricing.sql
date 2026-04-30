-- ============================================================
-- Naimedia Store — Duration Pricing & Product Image Migration
-- Run this in your Supabase SQL Editor
-- ============================================================

-- Add image URL column to products
ALTER TABLE products ADD COLUMN IF NOT EXISTS image_url TEXT DEFAULT NULL;

-- Add duration pricing columns
ALTER TABLE products ADD COLUMN IF NOT EXISTS price_1m  NUMERIC(10,2) DEFAULT NULL;
ALTER TABLE products ADD COLUMN IF NOT EXISTS price_3m  NUMERIC(10,2) DEFAULT NULL;
ALTER TABLE products ADD COLUMN IF NOT EXISTS price_6m  NUMERIC(10,2) DEFAULT NULL;
ALTER TABLE products ADD COLUMN IF NOT EXISTS price_1y  NUMERIC(10,2) DEFAULT NULL;

-- Verify the columns were added
SELECT column_name, data_type 
FROM information_schema.columns 
WHERE table_name = 'products' 
  AND column_name IN ('image_url', 'price_1m', 'price_3m', 'price_6m', 'price_1y');
