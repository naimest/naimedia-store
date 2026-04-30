import 'dotenv/config';
import express from 'express';
import { createClient } from '@supabase/supabase-js';

/* ============================================================
   CONFIG — loaded from .env
   ============================================================ */
const SUPABASE_URL    = process.env.SUPABASE_URL;
const SUPABASE_SR_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const WEBHOOK_SECRET  = process.env.WEBHOOK_SECRET;
const PORT            = process.env.PORT || 3001;

if (!SUPABASE_URL || !SUPABASE_SR_KEY || !WEBHOOK_SECRET) {
  console.error('\n❌  Missing .env variables. Open webhook/.env and fill in:\n');
  console.error('   SUPABASE_URL              → from Supabase Project Settings → API');
  console.error('   SUPABASE_SERVICE_ROLE_KEY → from Supabase Project Settings → API');
  console.error('   WEBHOOK_SECRET            → any strong secret string\n');
  process.exit(1);
}

/* ============================================================
   SUPABASE ADMIN CLIENT (service role bypasses RLS)
   ============================================================ */
const supabase = createClient(SUPABASE_URL, SUPABASE_SR_KEY, {
  auth: { autoRefreshToken: false, persistSession: false }
});

/* ============================================================
   AMOUNT PARSER
   Tries to extract a numeric amount from bank notification text.
   Add or adjust patterns for your specific bank format.
   ============================================================ */
function parseAmount(text) {
  if (!text) return null;

  // Priority-ordered patterns — most specific first
  const patterns = [
    // "received 50.00", "credited 50", "deposited 50"
    /(?:received|credit(?:ed)?|deposit(?:ed)?|paid|payment)[^\d$€£]*[$€£]?\s*(\d[\d,]*(?:\.\d{1,2})?)/i,
    // "$50.00", "$ 50", "USD 50", "LBP 50000"
    /(?:\$|USD|LBP|EUR|GBP|€|£)\s*(\d[\d,]*(?:\.\d{1,2})?)/i,
    // "50.00 USD", "50$ "
    /(\d[\d,]*(?:\.\d{1,2})?)\s*(?:USD|LBP|EUR|GBP|€|£|\$)/i,
    // "amount: 50.00" or "amount 50"
    /amount[:\s]+(\d[\d,]*(?:\.\d{1,2})?)/i,
    // "total: 50.00"
    /total[:\s]+(\d[\d,]*(?:\.\d{1,2})?)/i,
    // Last resort: first number in the string
    /(\d[\d,]*(?:\.\d{1,2})?)/,
  ];

  for (const pattern of patterns) {
    const m = text.match(pattern);
    if (m) {
      // Remove commas (thousands separator) and parse
      const amount = parseFloat(m[1].replace(/,/g, ''));
      if (!isNaN(amount) && amount > 0) return amount;
    }
  }
  return null;
}

/* ============================================================
   EXPRESS APP
   ============================================================ */
const app = express();
app.use(express.json());

// Log every incoming request
app.use((req, _res, next) => {
  console.log(`[${new Date().toLocaleTimeString()}] ${req.method} ${req.path}`);
  next();
});

/* ============================================================
   POST /add-balance
   MacroDroid hits this endpoint with bank notification data.

   Expected body:
   {
     "secret":           "your_webhook_secret",
     "userEmail":        "customer@email.com",
     "amount":           50,           ← optional: send parsed amount directly
     "notificationText": "full text"   ← optional: server will try to parse amount
   }
   ============================================================ */
app.post('/add-balance', async (req, res) => {
  const { secret, userEmail, amount, notificationText } = req.body ?? {};

  // ── 1. Auth ────────────────────────────────────────────────
  if (!secret || secret !== WEBHOOK_SECRET) {
    console.warn('⛔  Unauthorized — wrong or missing secret');
    return res.status(401).json({ error: 'Unauthorized' });
  }

  if (!userEmail) {
    return res.status(400).json({ error: '`userEmail` is required' });
  }

  // ── 2. Determine amount ────────────────────────────────────
  let addAmount = parseFloat(amount);
  if (isNaN(addAmount) || addAmount <= 0) {
    addAmount = parseAmount(notificationText);
    if (addAmount) {
      console.log(`📩  Parsed $${addAmount} from notification: "${notificationText}"`);
    }
  }

  if (!addAmount || addAmount <= 0) {
    console.warn('⚠️  Could not determine a valid amount');
    return res.status(400).json({
      error: 'Could not determine amount',
      hint: 'Send `amount` directly or provide `notificationText` with a recognizable number',
      notificationText
    });
  }

  // ── 3. Find user by email ──────────────────────────────────
  try {
    const { data: { users }, error: listErr } = await supabase.auth.admin.listUsers({ perPage: 1000 });
    if (listErr) throw listErr;

    const authUser = users.find(u => u.email?.toLowerCase() === userEmail.toLowerCase());
    if (!authUser) {
      return res.status(404).json({ error: `No user found with email: ${userEmail}` });
    }

    // ── 4. Get current balance ─────────────────────────────────
    const { data: profile, error: profileErr } = await supabase
      .from('profiles')
      .select('name, balance')
      .eq('id', authUser.id)
      .single();
    if (profileErr) throw profileErr;

    const oldBalance = parseFloat(profile.balance) || 0;
    const newBalance = Math.round((oldBalance + addAmount) * 100) / 100;

    // ── 5. Update balance ──────────────────────────────────────
    const { error: updateErr } = await supabase
      .from('profiles')
      .update({ balance: newBalance })
      .eq('id', authUser.id);
    if (updateErr) throw updateErr;

    const msg = `Added $${addAmount} to ${profile.name} (${userEmail})  |  Balance: $${oldBalance} → $${newBalance}`;
    console.log('✅ ', msg);

    return res.json({
      success:    true,
      message:    msg,
      userName:   profile.name,
      userEmail,
      addAmount,
      oldBalance,
      newBalance
    });

  } catch (err) {
    console.error('❌ ', err.message);
    return res.status(500).json({ error: err.message });
  }
});

/* ============================================================
   GET /health
   MacroDroid can poll this to check the server is up.
   ============================================================ */
app.get('/health', (_req, res) => {
  res.json({ ok: true, server: 'naimedia-webhook', time: new Date().toISOString() });
});

/* ============================================================
   GET /users
   Helper: list all non-admin users + emails (for MacroDroid config)
   Requires ?secret=... in query string.
   ============================================================ */
app.get('/users', async (req, res) => {
  if (req.query.secret !== WEBHOOK_SECRET) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('id, name, role, balance')
      .neq('role', 'admin')
      .order('name');
    if (error) throw error;

    // Get emails from auth
    const { data: { users } } = await supabase.auth.admin.listUsers({ perPage: 1000 });
    const emailMap = {};
    users.forEach(u => { emailMap[u.id] = u.email; });

    const result = (data || []).map(p => ({
      name:    p.name,
      email:   emailMap[p.id] || '—',
      role:    p.role,
      balance: p.balance
    }));
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ============================================================
   START
   ============================================================ */

// Detect local IP for display
import os from 'os';
function getLocalIP() {
  const nets = os.networkInterfaces();
  for (const ifaces of Object.values(nets)) {
    for (const iface of (ifaces || [])) {
      if (iface.family === 'IPv4' && !iface.internal) return iface.address;
    }
  }
  return 'YOUR_LOCAL_IP';
}
const localIP = getLocalIP();

app.listen(PORT, '0.0.0.0', () => {
  console.log('\n╔════════════════════════════════════════╗');
  console.log('║   Naimedia Webhook Server              ║');
  console.log('╚════════════════════════════════════════╝');
  console.log(`\n  🟢  Running on port ${PORT}`);
  console.log('\n  Endpoints:');
  console.log(`     POST  http://localhost:${PORT}/add-balance`);
  console.log(`     GET   http://localhost:${PORT}/health`);
  console.log(`     GET   http://localhost:${PORT}/users?secret=...`);
  console.log(`\n  📱  MacroDroid URL (same WiFi):`);
  console.log(`     http://${localIP}:${PORT}/add-balance`);
  console.log('\n  💡  For internet access — run in a new terminal:');
  console.log('      npx ngrok http ' + PORT);
  console.log('      Then use the https://xxxx.ngrok.io URL in MacroDroid\n');
});

