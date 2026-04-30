import { createClient } from '@supabase/supabase-js';
import fs from 'fs';
import { supabase } from './src/supabase.js';

async function run() {
  const { data, error } = await supabase.rpc('get_triggers_info'); // Nope
}
// I can't easily query information_schema from the JS client if it blocks it. 
// Actually, with the supabase admin key I could, but I only have the anon key.
