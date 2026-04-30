import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL  = 'https://gxmeponkoynaaltcsqpa.supabase.co';
const SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imd4bWVwb25rb3luYWFsdGNzcXBhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU4NDY2MTYsImV4cCI6MjA5MTQyMjYxNn0.5JqJ_s-jUm8Kq8d7amamMH7KKyT5yLoRs2o_BjmFoec';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON);
