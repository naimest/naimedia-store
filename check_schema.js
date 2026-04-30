import { createClient } from '@supabase/supabase-js';
import fs from 'fs';

// Read env variables or config from somewhere? 
// The project uses vite, so it's in src/supabase.js
import { supabase } from './src/supabase.js';

async function run() {
  const { data, error } = await supabase.rpc('get_schema_info'); // if such function exists... no.
  // Instead, just fetch one product and see if stock_count is returned
  const { data: p } = await supabase.from('products').select('*').limit(1);
  console.log("Product columns:", Object.keys(p[0] || {}));
}
run();
