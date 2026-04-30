import { createClient } from '@supabase/supabase-js';
import { supabase } from './src/supabase.js';

async function run() {
  const { data, error } = await supabase.from('products').insert({ name: 'Test Product', description: 'desc', price: 0 }).select();
  console.log("Insert result:", error ? error.message : "Success");
  if (data) {
    await supabase.from('products').delete().eq('id', data[0].id);
  }
}
run();
