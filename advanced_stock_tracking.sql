-- ============================================================
-- Naimedia Store — Advanced Stock Pooling per Duration
-- Run this in your Supabase SQL Editor
-- ============================================================

-- 1. Add Stock Tracking Preference per duration to `products` table
-- Values can be: 'shared', 'individual', 'none'
ALTER TABLE products ADD COLUMN IF NOT EXISTS stock_type_1m VARCHAR(20) DEFAULT 'shared';
ALTER TABLE products ADD COLUMN IF NOT EXISTS stock_type_3m VARCHAR(20) DEFAULT 'shared';
ALTER TABLE products ADD COLUMN IF NOT EXISTS stock_type_6m VARCHAR(20) DEFAULT 'shared';
ALTER TABLE products ADD COLUMN IF NOT EXISTS stock_type_1y VARCHAR(20) DEFAULT 'shared';

-- 2. Add Pool category to `stock_items`
-- Values can be: 'shared', '1m', '3m', '6m', '1y'
ALTER TABLE stock_items ADD COLUMN IF NOT EXISTS pool VARCHAR(20) DEFAULT 'shared';

-- 3. Force schema cache refresh
NOTIFY pgrst, 'reload schema';

-- 4. Recreate the place_order function to handle Duration Pools
CREATE OR REPLACE FUNCTION public.place_order(
  p_product_id   uuid,
  p_user_id      uuid,
  p_user_email   text,
  p_user_name    text,
  p_user_input   text,
  p_input_label  text,
  p_price        numeric,
  p_duration_key text DEFAULT NULL -- e.g., '1m', '3m', '6m', '1y'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_balance      numeric;
  v_stock        stock_items%ROWTYPE;
  v_order_id     uuid;
  v_product      products%ROWTYPE;
  v_requires_stock boolean;
  v_target_pool  varchar(20);
  v_stock_type   varchar(20);
BEGIN
  -- Get product details
  SELECT * INTO v_product FROM products WHERE id = p_product_id;
  
  -- Determine which stock pool to use based on the requested duration
  v_requires_stock := v_product.has_stock; -- Default fallback
  v_target_pool := 'shared'; -- Default fallback pool
  
  IF p_duration_key = '1m' THEN
    v_stock_type := v_product.stock_type_1m;
  ELSIF p_duration_key = '3m' THEN
    v_stock_type := v_product.stock_type_3m;
  ELSIF p_duration_key = '6m' THEN
    v_stock_type := v_product.stock_type_6m;
  ELSIF p_duration_key = '1y' THEN
    v_stock_type := v_product.stock_type_1y;
  ELSE
    v_stock_type := 'shared'; -- Fallback if duration key is empty
  END IF;

  IF v_stock_type = 'none' THEN
    v_requires_stock := false;
  ELSIF v_stock_type = 'individual' THEN
    v_requires_stock := true;
    v_target_pool := p_duration_key;
  ELSIF v_stock_type = 'shared' THEN
    v_requires_stock := true;
    v_target_pool := 'shared';
  END IF;

  -- Check user balance
  SELECT balance INTO v_balance FROM profiles WHERE id = p_user_id;
  IF v_balance < p_price THEN
    RAISE EXCEPTION 'INSUFFICIENT_BALANCE';
  END IF;

  -- If product requires digital stock from the determined pool, claim an item atomically
  IF v_requires_stock THEN
    SELECT * INTO v_stock
    FROM   stock_items
    WHERE  product_id = p_product_id AND is_used = false AND pool = v_target_pool
    ORDER  BY created_at ASC
    LIMIT  1
    FOR UPDATE SKIP LOCKED;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'OUT_OF_STOCK';
    END IF;

    -- Mark stock as used
    UPDATE stock_items
    SET    is_used = true, used_by = p_user_id, used_at = now()
    WHERE  id = v_stock.id;
  END IF;

  -- Deduct balance
  UPDATE profiles
  SET    balance = balance - p_price
  WHERE  id = p_user_id;

  -- Create order record
  INSERT INTO orders (
    user_id, product_id, product_name, user_email, user_name,
    user_input, input_label, stock_item_id, price, status
  ) VALUES (
    p_user_id, p_product_id, v_product.name, p_user_email, p_user_name,
    p_user_input, p_input_label, v_stock.id, p_price, 'completed'
  )
  RETURNING id INTO v_order_id;

  RETURN jsonb_build_object(
    'order_id',      v_order_id,
    'product_name',  v_product.name,
    'stock_content', v_stock.content,
    'new_balance',   v_balance - p_price,
    'pool_used',     v_target_pool
  );
END;
$$;
