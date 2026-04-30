import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

async function test() {
  // Get an existing product
  const { data: products } = await supabase.from('products').select('*').limit(1);
  if (!products || products.length === 0) return console.log('No products');
  const p = products[0];

  // Get test user
  const { data: users } = await supabase.from('profiles').select('*').limit(1);
  const u = users[0];

  console.log(`Testing place_order for product ${p.name} (has_stock: ${p.has_stock}) as user ${u.name}`);
  
  const { data, error } = await supabase.rpc('place_order', {
    p_product_id: p.id,
    p_user_id: u.id,
    p_user_email: 'test@test.com',
    p_user_name: u.name,
    p_user_input: 'Test input',
    p_input_label: 'ID',
    p_price: 0
  });

  console.log('Result:', data, 'Error:', error);
}

test();
