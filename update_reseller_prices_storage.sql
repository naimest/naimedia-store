-- ============================================================
-- Naimedia Store — Complete Schema Update & Storage Setup
-- Run this in your Supabase SQL Editor
-- ============================================================

-- 1. Add ALL required product columns (Client & Reseller Durations + Image + Active Toggle)
ALTER TABLE products ADD COLUMN IF NOT EXISTS image_url TEXT DEFAULT NULL;
ALTER TABLE products ADD COLUMN IF NOT EXISTS price_1m NUMERIC(10,2) DEFAULT NULL;
ALTER TABLE products ADD COLUMN IF NOT EXISTS price_3m NUMERIC(10,2) DEFAULT NULL;
ALTER TABLE products ADD COLUMN IF NOT EXISTS price_6m NUMERIC(10,2) DEFAULT NULL;
ALTER TABLE products ADD COLUMN IF NOT EXISTS price_1y NUMERIC(10,2) DEFAULT NULL;
ALTER TABLE products ADD COLUMN IF NOT EXISTS reseller_price_1m NUMERIC(10,2) DEFAULT NULL;
ALTER TABLE products ADD COLUMN IF NOT EXISTS reseller_price_3m NUMERIC(10,2) DEFAULT NULL;
ALTER TABLE products ADD COLUMN IF NOT EXISTS reseller_price_6m NUMERIC(10,2) DEFAULT NULL;
ALTER TABLE products ADD COLUMN IF NOT EXISTS reseller_price_1y NUMERIC(10,2) DEFAULT NULL;
-- Feature 7: Product Enable/Disable
ALTER TABLE products ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT true;

-- 2. Force schema cache refresh
NOTIFY pgrst, 'reload schema';

-- 3. Fix Product Deletion (Allow Cascading Deletes)
-- This ensures that when you delete a product, its associated orders and stock are safely removed.
ALTER TABLE stock_items DROP CONSTRAINT IF EXISTS stock_items_product_id_fkey;
ALTER TABLE stock_items ADD CONSTRAINT stock_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE;

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_product_id_fkey;
ALTER TABLE orders ADD CONSTRAINT orders_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE;

-- 4. Advanced Stock Pooling (for per-duration stock tracking)
ALTER TABLE products ADD COLUMN IF NOT EXISTS stock_type_1m VARCHAR(20) DEFAULT 'shared';
ALTER TABLE products ADD COLUMN IF NOT EXISTS stock_type_3m VARCHAR(20) DEFAULT 'shared';
ALTER TABLE products ADD COLUMN IF NOT EXISTS stock_type_6m VARCHAR(20) DEFAULT 'shared';
ALTER TABLE products ADD COLUMN IF NOT EXISTS stock_type_1y VARCHAR(20) DEFAULT 'shared';
ALTER TABLE stock_items ADD COLUMN IF NOT EXISTS pool VARCHAR(20) DEFAULT 'shared';

-- 5. Feature 6: Admin Notes on user profiles
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS admin_note TEXT DEFAULT NULL;

-- 6. Create the Storage Bucket for Product Images
INSERT INTO storage.buckets (id, name, public)
VALUES ('product-images', 'product-images', true)
ON CONFLICT (id) DO NOTHING;

-- 7. Set up Storage Policies to allow public reading and authenticated uploads
-- Drop existing policies first to prevent "already exists" errors
DROP POLICY IF EXISTS "Public Access" ON storage.objects;
DROP POLICY IF EXISTS "Admin Upload Access" ON storage.objects;
DROP POLICY IF EXISTS "Admin Update Access" ON storage.objects;
DROP POLICY IF EXISTS "Admin Delete Access" ON storage.objects;

-- Allow public to read images
CREATE POLICY "Public Access" ON storage.objects FOR SELECT USING ( bucket_id = 'product-images' );
-- Allow authenticated users (admin) to modify images
CREATE POLICY "Admin Upload Access" ON storage.objects FOR INSERT TO authenticated WITH CHECK ( bucket_id = 'product-images' );
CREATE POLICY "Admin Update Access" ON storage.objects FOR UPDATE TO authenticated USING ( bucket_id = 'product-images' );
CREATE POLICY "Admin Delete Access" ON storage.objects FOR DELETE TO authenticated USING ( bucket_id = 'product-images' );

-- NOTIFY again after all columns added
NOTIFY pgrst, 'reload schema';

-- Verify all key columns were added
SELECT column_name, data_type 
FROM information_schema.columns 
WHERE table_name = 'products' 
  AND column_name IN ('price_1m', 'reseller_price_1m', 'image_url', 'is_active', 'stock_type_1m');
