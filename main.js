import './style.css';
import { supabase } from './src/supabase.js';

/* ============================================================
   STATE
   ============================================================ */
let currentUser = null; // { id, email, profile: { name, role, balance, ... } }
let products    = [];
let cart        = JSON.parse(localStorage.getItem('nm_cart') || '[]');
let telegramCfg = JSON.parse(localStorage.getItem('nm_telegram') || '{}');
let whatsappCfg = JSON.parse(localStorage.getItem('nm_whatsapp') || '{}'); // { number: '...' }

const isAdmin    = () => currentUser?.profile?.role === 'admin';
const isReseller = () => currentUser?.profile?.role === 'reseller';
const isLoggedIn = () => !!currentUser;

/* ============================================================
   SUPABASE — AUTH
   ============================================================ */
async function signIn(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data;
}

window.signInWithGoogle = async function() {
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: window.location.origin }
  });
  if (error) toast('Google login failed', 'error');
}

async function signUp(email, password, name, phone) {
  // Role is always 'client' by default — only admin can change it
  const { data, error } = await supabase.auth.signUp({
    email, password,
    options: { data: { name, phone, role: 'client' } }
  });
  if (error) throw error;
  return data;
}
async function signOut() { await supabase.auth.signOut(); }

async function loadUserProfile(authUser) {
  const { data: profile, error } = await supabase
    .from('profiles').select('*').eq('id', authUser.id).single();
  if (error || !profile) return null;
  currentUser = { id: authUser.id, email: authUser.email, profile };
  return currentUser;
}

async function refreshCurrentProfile() {
  if (!currentUser) return;
  const { data } = await supabase.from('profiles').select('*').eq('id', currentUser.id).single();
  if (data) currentUser.profile = data;
}

/* ============================================================
   SUPABASE — PRODUCTS
   ============================================================ */
async function fetchProducts() {
  const { data, error } = await supabase.from('products').select('*').order('created_at', { ascending: true });
  if (error) { console.error(error); return []; }
  return data || [];
}
async function fetchActiveProducts() {
  const { data, error } = await supabase.from('products').select('*').neq('is_active', false).order('created_at', { ascending: true });
  if (error) { console.error(error); return []; }
  return data || [];
}
async function insertProduct(p) {
  const { data, error } = await supabase.from('products').insert([p]).select().single();
  if (error) throw error; return data;
}
async function updateProduct(id, p) {
  const { data, error } = await supabase.from('products').update(p).eq('id', id).select().single();
  if (error) throw error; return data;
}
async function deleteProduct(id) {
  const { error } = await supabase.from('products').delete().eq('id', id);
  if (error) throw new Error('Cannot delete product. ' + (error.message || ''));
}

/* ============================================================
   SUPABASE — USERS / PROFILES
   ============================================================ */
async function fetchAllUsers() {
  const { data, error } = await supabase
    .from('profiles').select('*').neq('role', 'admin').order('created_at', { ascending: false });
  if (error) return [];
  return data || [];
}
async function changeUserRole(userId, newRole) {
  const { error } = await supabase.rpc('update_user_role', { target_user_id: userId, new_role: newRole });
  if (error) throw error;
}
async function setUserBalance(userId, balance) {
  const { error } = await supabase.rpc('set_user_balance', { target_user_id: userId, new_balance: balance });
  if (error) throw error;
}
async function deleteUser(userId) {
  const { error } = await supabase.rpc('admin_delete_user', { target_user_id: userId });
  if (error) throw error;
}
async function fetchProfileStats() {
  const { data } = await supabase.from('profiles').select('role');
  const all = data || [];
  return {
    total:     all.filter(u => u.role !== 'admin').length,
    resellers: all.filter(u => u.role === 'reseller').length,
    clients:   all.filter(u => u.role === 'client').length
  };
}
async function saveUserNote(userId, note) {
  const { error } = await supabase.from('profiles').update({ admin_note: note }).eq('id', userId);
  if (error) throw error;
}
async function fetchUserOrders() {
  if (!currentUser) return [];
  const { data, error } = await supabase.from('orders').select('*').eq('user_id', currentUser.id).order('created_at', { ascending: false });
  if (error) return [];
  return data || [];
}

/* ============================================================
   SUPABASE — STOCK
   ============================================================ */
async function fetchStockItems(productId, pool = 'shared') {
  const { data, error } = await supabase
    .from('stock_items').select('*')
    .eq('product_id', productId)
    .eq('pool', pool)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data || [];
}
async function addStockItems(productId, lines, pool = 'shared') {
  const rows = lines.filter(l => l.trim()).map(content => ({ product_id: productId, content: content.trim(), pool }));
  if (!rows.length) throw new Error('No items to add');
  const { error } = await supabase.from('stock_items').insert(rows);
  if (error) throw error;
}
async function deleteStockItem(id) {
  const { error } = await supabase.from('stock_items').delete().eq('id', id);
  if (error) throw error;
}

/* ============================================================
   SUPABASE — ORDERS
   ============================================================ */
async function placeOrder({ productId, userInput, inputLabel, price, durationKey }) {
  const { data, error } = await supabase.rpc('place_order', {
    p_product_id:   productId,
    p_user_id:      currentUser.id,
    p_user_email:   currentUser.email,
    p_user_name:    currentUser.profile.name,
    p_user_input:   userInput,
    p_input_label:  inputLabel,
    p_price:        price,
    p_duration_key: durationKey || null
  });
  if (error) throw error;
  return data; // { order_id, product_name, stock_content, new_balance }
}
async function fetchAllOrders() {
  const { data, error } = await supabase.from('orders').select('*').order('created_at', { ascending: false });
  if (error) return [];
  return data || [];
}

/* ============================================================
   TELEGRAM NOTIFICATION
   ============================================================ */
async function sendTelegramNotification({ productName, userName, userEmail, inputLabel, userInput, stockContent, price }) {
  // Using plain text (no Markdown) for reliability
  const lines = [
    '🛒 New Order — Naimedia Store',
    '━━━━━━━━━━━━━━━━━━━━',
    '📦 Product: ' + productName,
    '👤 Customer: ' + userName,
    '📧 Email: ' + userEmail,
    '📝 ' + inputLabel + ': ' + userInput,
    stockContent ? ('✅ Assigned Account:\n' + stockContent) : '',
    '💰 Amount: $' + Number(price).toLocaleString(),
    '🕐 Time: ' + new Date().toLocaleString()
  ].filter(Boolean).join('\n');

  console.log('Sending TG payload (via Edge Function):', lines);

  try {
    const res = await fetch('https://gxmeponkoynaaltcsqpa.supabase.co/functions/v1/telegram-notify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imd4bWVwb25rb3luYWFsdGNzcXBhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU4NDY2MTYsImV4cCI6MjA5MTQyMjYxNn0.5JqJ_s-jUm8Kq8d7amamMH7KKyT5yLoRs2o_BjmFoec'
      },
      body: JSON.stringify({ text: lines })
    });
    
    if (!res.ok) {
      const errText = await res.text();
      console.warn('Telegram Edge Function HTTP error:', res.status, errText);
      toast('Telegram error ' + res.status + ': ' + errText.substring(0,40), 'error');
    }
  } catch (e) {
    console.warn('Telegram edge request failed:', e);
    toast('Network fetch failed', 'error');
  }
}

/* ============================================================
   TOAST
   ============================================================ */
const toastContainer = document.createElement('div');
toastContainer.className = 'toast-container';
document.body.appendChild(toastContainer);

function toast(msg, type = 'info') {
  const icons = { success: '✅', error: '❌', info: 'ℹ️' };
  const el = document.createElement('div');
  el.className = 'toast toast-' + type;
  el.innerHTML = '<span>' + icons[type] + '</span><span>' + msg + '</span>';
  toastContainer.appendChild(el);
  setTimeout(() => {
    el.classList.add('toast-out');
    el.addEventListener('animationend', () => el.remove(), { once: true });
  }, 3500);
}

/* ============================================================
   ROUTER & PATH NAVIGATION
   ============================================================ */
const ROUTE_MAP = {
  store: '/home',
  admin: '/admin',
  clients: '/clients',
  orders: '/orders',
  topup: '/topup',
  login: '/login',
  register: '/register',
  'forgot-password': '/forgot-password'
};

window.navigate = function (page, subtab = null, pushHistory = true) {
  if (page === 'clients') {
    page = 'admin';
    subtab = 'users';
  }

  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  const targetPage = document.getElementById('page-' + page);
  if (targetPage) targetPage.classList.add('active');
  window.scrollTo({ top: 0 });

  // Show/hide WhatsApp FAB: hide on admin page
  const fab = document.getElementById('whatsapp-fab');
  if (fab) fab.style.display = (page === 'admin') ? 'none' : '';

  // Sync mobile bottom nav
  document.querySelectorAll('.mob-nav-item').forEach(el => el.classList.remove('active'));
  const activeTab = document.querySelector(`.mob-nav-item[data-page="${page}"]`);
  if (activeTab) activeTab.classList.add('active');

  // Show/hide bottom nav (only on store, topup, orders pages)
  const bnav = document.getElementById('mobile-bottom-nav');
  if (bnav) bnav.style.display = ['store','topup','orders'].includes(page) ? '' : 'none';

  if (page === 'admin' && subtab && typeof window.switchAdminTab === 'function') {
    window.switchAdminTab(subtab, false);
  }

  // Update browser URL
  if (pushHistory) {
    let targetUrl = ROUTE_MAP[page] || '/' + page;
    if (page === 'admin') {
      if (subtab === 'users') targetUrl = '/clients';
      else if (subtab && subtab !== 'overview') targetUrl = '/admin/' + subtab;
      else targetUrl = '/admin';
    }
    if (window.location.pathname !== targetUrl) {
      window.history.pushState({ page, subtab }, '', targetUrl);
    }
  }

  refreshAllNavbars();
};

window.handleUrlRoute = async function () {
  const rawPath = window.location.pathname.toLowerCase().trim();
  const path = (rawPath.length > 1 && rawPath.endsWith('/')) ? rawPath.slice(0, -1) : rawPath;

  if (path === '/' || path === '/home' || path === '/store') {
    window.navigate('store', null, false);
    renderStore();
  } else if (path === '/admin' || path === '/admin/overview') {
    if (isLoggedIn() && !isAdmin()) {
      toast('Access denied: Admins only', 'error');
      window.navigate('store', null, false);
    } else {
      window.navigate('admin', 'overview', false);
      if (isLoggedIn()) await refreshAdminPage();
    }
  } else if (path === '/clients' || path === '/admin/clients' || path === '/admin/users') {
    if (isLoggedIn() && !isAdmin()) {
      toast('Access denied: Admins only', 'error');
      window.navigate('store', null, false);
    } else {
      window.navigate('admin', 'users', false);
      if (isLoggedIn()) {
        await refreshAdminPage();
        renderAdminUsers();
      }
    }
  } else if (path === '/admin/products') {
    if (isLoggedIn() && !isAdmin()) {
      toast('Access denied: Admins only', 'error');
      window.navigate('store', null, false);
    } else {
      window.navigate('admin', 'products', false);
      if (isLoggedIn()) await refreshAdminPage();
    }
  } else if (path === '/admin/orders') {
    if (isLoggedIn() && !isAdmin()) {
      toast('Access denied: Admins only', 'error');
      window.navigate('store', null, false);
    } else {
      window.navigate('admin', 'orders', false);
      if (isLoggedIn()) {
        await refreshAdminPage();
        renderAdminOrders();
      }
    }
  } else if (path === '/admin/netflix') {
    if (isLoggedIn() && !isAdmin()) {
      toast('Access denied: Admins only', 'error');
      window.navigate('store', null, false);
    } else {
      window.navigate('admin', 'netflix', false);
    }
  } else if (path === '/admin/settings') {
    if (isLoggedIn() && !isAdmin()) {
      toast('Access denied: Admins only', 'error');
      window.navigate('store', null, false);
    } else {
      window.navigate('admin', 'settings', false);
    }
  } else if (path === '/orders' || path === '/my-orders') {
    if (isAdmin()) {
      window.navigate('admin', 'orders', false);
      if (isLoggedIn()) {
        await refreshAdminPage();
        renderAdminOrders();
      }
    } else {
      window.navigate('orders', null, false);
      renderOrderHistory();
    }
  } else if (path === '/topup' || path === '/balance') {
    window.navigate('topup', null, false);
    renderTopup();
  } else if (path === '/login') {
    window.navigate('login', null, false);
  } else if (path === '/register') {
    window.navigate('register', null, false);
  } else if (path === '/forgot-password') {
    window.navigate('forgot-password', null, false);
  } else {
    window.navigate('store', null, false);
    renderStore();
  }
};

window.addEventListener('popstate', () => {
  window.handleUrlRoute();
});

/* ============================================================
   NAVBAR
   ============================================================ */
function renderNavbar(id) {
  const el = document.getElementById(id);
  if (!el) return;
  const roleCls = { admin: 'badge-admin', reseller: 'badge-reseller', client: 'badge-client' };
  const initials = currentUser
    ? currentUser.profile.name.split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2)
    : '';
  const balance = currentUser?.profile?.balance ?? 0;
  const curPath = window.location.pathname.toLowerCase();

  el.innerHTML = `
    <nav class="navbar">
      <div class="nav-inner">
        <span class="logo" onclick="navigate(${currentUser ? (isAdmin() ? "'admin'" : "'store'") : "'login'"})">naimedia<span class="dot">.</span></span>
        <div class="nav-right">
          ${currentUser ? `
            <ul class="nav-links">
              <li><a href="/home" class="${(curPath==='/home'||curPath==='/store'||curPath==='/')?'active-nav':''}" onclick="event.preventDefault();navigate('store');renderStore();">Home</a></li>
              ${isAdmin() ? `
                <li><a href="/admin" class="${curPath==='/admin'?'active-nav':''}" onclick="event.preventDefault();navigate('admin','overview')">Overview</a></li>
                <li><a href="/clients" class="${curPath==='/clients'?'active-nav':''}" onclick="event.preventDefault();navigate('clients')">Clients</a></li>
                <li><a href="/admin/orders" class="${curPath==='/admin/orders'?'active-nav':''}" onclick="event.preventDefault();navigate('admin','orders')">Orders</a></li>
                <li><a href="/admin/products" class="${curPath==='/admin/products'?'active-nav':''}" onclick="event.preventDefault();navigate('admin','products')">Products</a></li>
              ` : `
                <li><a href="/orders" class="${curPath==='/orders'?'active-nav':''}" onclick="event.preventDefault();navigate('orders');renderOrderHistory();">My Orders</a></li>
                <li><a href="/topup" class="${curPath==='/topup'?'active-nav':''}" onclick="event.preventDefault();navigate('topup');renderTopup();" style="color:var(--gold-light);font-weight:600;">+ Top Up</a></li>
              `}
            </ul>
            <span class="badge-role ${roleCls[currentUser.profile.role] || 'badge-client'}">${currentUser.profile.role}</span>
            ${!isAdmin() ? `
              <div class="balance-pill" onclick="navigate('topup');renderTopup()" title="Add Balance">
                <span class="balance-pill-label">BAL</span>
                <span class="balance-pill-amount">$${Number(balance).toFixed(2)}</span>
              </div>` : ''}
            <div class="user-menu">
              <button class="cart-btn" onclick="openCart()" aria-label="Cart">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>
                <span class="cart-badge">${cart.length}</span>
              </button>
              <div class="user-avatar" title="${currentUser.profile.name}">${initials}</div>
              <button class="btn btn-secondary btn-sm" onclick="handleLogout()">Logout</button>
            </div>
          ` : `
            <span class="nav-tagline">Premium Digital Subscriptions</span>
            <div class="nav-auth-btns">
              <button class="btn btn-ghost btn-sm" onclick="navigate('login')">Login</button>
              <button class="btn btn-primary btn-sm" onclick="navigate('register')">Get Started</button>
            </div>
          `}
        </div>
      </div>
    </nav>`;
}
function refreshAllNavbars() { 
  renderNavbar('store-nav'); renderNavbar('admin-nav'); renderNavbar('topup-nav'); renderNavbar('orders-nav');
  const heroBtn = document.getElementById('hero-register-btn');
  if (heroBtn) heroBtn.style.display = isLoggedIn() ? 'none' : 'inline-flex';
}

/* ============================================================
   AUTH — LOGIN
   ============================================================ */
function initLogin() {
  const form = document.getElementById('login-form');
  const alertBox = document.getElementById('login-alert');
  document.getElementById('go-register').addEventListener('click', e => { e.preventDefault(); navigate('register'); });
  document.getElementById('go-forgot-password').addEventListener('click', e => { e.preventDefault(); navigate('forgot-password'); });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    alertBox.classList.add('hidden');
    const btn = form.querySelector('[type="submit"]');
    btn.disabled = true; btn.textContent = 'Signing in…';
    try {
      await signIn(document.getElementById('login-email').value.trim(), document.getElementById('login-password').value);
    } catch (err) {
      alertBox.textContent = '❌ ' + (err.message || 'Invalid credentials.');
      alertBox.classList.remove('hidden');
      btn.disabled = false; btn.textContent = 'Sign In';
    }
  });
}

/* ============================================================
   AUTH — REGISTER (no role selector — everyone is client by default)
   ============================================================ */
function initRegister() {
  const form = document.getElementById('register-form');
  const alertBox = document.getElementById('register-alert');
  document.getElementById('go-login').addEventListener('click', e => { e.preventDefault(); navigate('login'); });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    alertBox.classList.add('hidden');
    alertBox.className = 'alert alert-error hidden';
    const btn = form.querySelector('[type="submit"]');
    btn.disabled = true; btn.textContent = 'Creating account…';
    const name        = document.getElementById('reg-name').value.trim();
    const countryCode = document.getElementById('reg-country-code').value;
    const phoneInput  = document.getElementById('reg-phone').value.trim();
    const phone       = countryCode + ' ' + phoneInput;
    const email       = document.getElementById('reg-email').value.trim();
    const password    = document.getElementById('reg-password').value;
    if (!name || !phoneInput || !email || !password) {
      alertBox.textContent = '⚠️ Please fill in all fields.'; alertBox.classList.remove('hidden');
      btn.disabled = false; btn.textContent = 'Create Account'; return;
    }
    if (password.length < 6) {
      alertBox.textContent = '⚠️ Password must be at least 6 characters.'; alertBox.classList.remove('hidden');
      btn.disabled = false; btn.textContent = 'Create Account'; return;
    }
    try {
      const data = await signUp(email, password, name, phone);
      if (data?.user && !data?.session) {
        alertBox.className = 'alert alert-info';
        alertBox.textContent = '📧 Check your email to confirm your account, then log in!';
        alertBox.classList.remove('hidden');
        btn.disabled = false; btn.textContent = 'Create Account';
      }
    } catch (err) {
      alertBox.className = 'alert alert-error';
      alertBox.textContent = '❌ ' + (err.message || 'Registration failed.');
      alertBox.classList.remove('hidden');
      btn.disabled = false; btn.textContent = 'Create Account';
    }
  });
}

function initForgotPassword() {
  const requestForm = document.getElementById('forgot-request-form');
  const verifyForm = document.getElementById('forgot-verify-form');
  const alertBox = document.getElementById('forgot-alert');
  const subtitle = document.getElementById('forgot-subtitle');
  
  document.getElementById('forgot-go-login').addEventListener('click', e => { 
    e.preventDefault(); 
    navigate('login');
    // Reset state
    requestForm.classList.remove('hidden');
    verifyForm.classList.add('hidden');
    subtitle.textContent = 'Reset your password';
    alertBox.classList.add('hidden');
  });

  // STEP 1: Request OTP
  requestForm.addEventListener('submit', async e => {
    e.preventDefault();
    alertBox.classList.add('hidden');
    alertBox.className = 'alert alert-error hidden';
    const btn = requestForm.querySelector('[type="submit"]');
    btn.disabled = true; btn.textContent = 'Sending Code…';
    const email = document.getElementById('forgot-email').value.trim();
    
    try {
      // Sending reset instructions (triggers OTP if template uses {{ .Token }})
      const { error } = await supabase.auth.resetPasswordForEmail(email);
      if (error) throw error;
      
      // Transition UI to Step 2
      requestForm.classList.add('hidden');
      verifyForm.classList.remove('hidden');
      subtitle.textContent = 'Enter Verification Code';
      
      alertBox.className = 'alert alert-info';
      alertBox.textContent = '📧 Verification code sent! Check your email.';
      alertBox.classList.remove('hidden');
    } catch (err) {
      alertBox.className = 'alert alert-error';
      alertBox.textContent = '❌ ' + (err.message || 'Failed to send code.');
      alertBox.classList.remove('hidden');
    }
    btn.disabled = false; btn.textContent = 'Send Verification Code';
  });

  // STEP 2: Verify OTP and Set New Password
  verifyForm.addEventListener('submit', async e => {
    e.preventDefault();
    alertBox.classList.add('hidden');
    alertBox.className = 'alert alert-error hidden';
    const btn = verifyForm.querySelector('[type="submit"]');
    btn.disabled = true; btn.textContent = 'Verifying & Updating…';
    
    const email = document.getElementById('forgot-email').value.trim();
    const token = document.getElementById('forgot-otp').value.trim();
    const password = document.getElementById('forgot-new-password').value;
    
    try {
      // 1. Verify OTP
      const { data, error: verifyError } = await supabase.auth.verifyOtp({ email, token, type: 'recovery' });
      if (verifyError) throw verifyError;
      if (!data?.session) throw new Error("Verification failed to establish a session.");

      // 2. Update Password (now that they are securely logged in)
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) throw updateError;
      
      toast('Password updated successfully! ✅', 'success');
      navigate('store'); // Automatically navigate to store since they are authenticated
    } catch (err) {
      alertBox.className = 'alert alert-error';
      const msg = err.message.includes('Token has expired or is invalid') ? '❌ Invalid or expired verification code.' : '❌ ' + (err.message || 'Failed to update password.');
      alertBox.textContent = msg;
      alertBox.classList.remove('hidden');
    }
    btn.disabled = false; btn.textContent = 'Update Password';
  });
}

function initResetPassword() {
  const form = document.getElementById('reset-form');
  const alertBox = document.getElementById('reset-alert');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    alertBox.classList.add('hidden');
    const btn = form.querySelector('[type="submit"]');
    btn.disabled = true; btn.textContent = 'Updating…';
    const password = document.getElementById('reset-password').value;
    
    if (password.length < 6) {
      alertBox.textContent = '⚠️ Password must be at least 6 characters.'; alertBox.classList.remove('hidden');
      btn.disabled = false; btn.textContent = 'Update Password'; return;
    }
    
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      
      toast('Password updated successfully! ✅', 'success');
      navigate('store'); // Automatically navigate to store since they are authenticated
    } catch (err) {
      alertBox.textContent = '❌ ' + (err.message || 'Failed to update password.');
      alertBox.classList.remove('hidden');
      btn.disabled = false; btn.textContent = 'Update Password';
    }
  });
}

async function handleLogout() {
  await signOut(); currentUser = null; cart = []; localStorage.removeItem('nm_cart');
  toast('Logged out! 👋', 'info'); refreshAllNavbars(); navigate('login');
}
window.handleLogout = handleLogout;

/* ============================================================
   STORE PAGE
   ============================================================ */
/* ============================================================
   DURATION PRICING HELPERS
   ============================================================ */
const DURATION_KEYS  = ['price_1m', 'price_3m', 'price_6m', 'price_1y'];
const DURATION_LABELS = ['1 Mo', '3 Mo', '6 Mo', '1 Yr'];
const DURATION_MONTHS = [1, 3, 6, 12];
// active duration index per product card (keyed by product id)
const activeDuration = {};

function hasDurationPricing(p) {
  return DURATION_KEYS.some(k => p[k] != null && p[k] > 0);
}

const RESELLER_DURATION_KEYS = ['reseller_price_1m', 'reseller_price_3m', 'reseller_price_6m', 'reseller_price_1y'];

function getActivePrice(p) {
  if (!hasDurationPricing(p)) {
    return isReseller() ? p.reseller_price : p.price;
  }
  const idx   = activeDuration[p.id] ?? 0;
  
  if (isReseller()) {
    const resBase = RESELLER_DURATION_KEYS[idx];
    if (p[resBase] != null && p[resBase] > 0) return p[resBase];
    // fallback if no explicit reseller duration price set
    const base = DURATION_KEYS[idx];
    const ratio = p.price > 0 ? (p.reseller_price / p.price) : 0.9;
    return +(p[base] * ratio).toFixed(2);
  }
  
  return p[DURATION_KEYS[idx]];
}

window.setDuration = function(productId, idx) {
  activeDuration[productId] = idx;
  // Re-render just this card's price + tabs
  const card = document.getElementById('card-' + productId);
  if (!card) return;
  const p = products.find(x => x.id === productId);
  if (!p) return;
  // Update tabs highlight
  card.querySelectorAll('.duration-tab').forEach((t, i) => {
    t.classList.toggle('active', i === idx);
  });
  // Update displayed price
  const priceEl = card.querySelector('.price-main, .price-reseller');
  const perEl   = card.querySelector('.price-per');
  const price   = getActivePrice(p);
  if (priceEl) priceEl.textContent = '$' + Number(price).toLocaleString();
  if (perEl)   perEl.textContent   = '/ ' + DURATION_MONTHS[idx] + (DURATION_MONTHS[idx] === 1 ? ' month' : ' months');
  // Update the action button data-price
  const btn = card.querySelector('[data-price]');
  if (btn) btn.dataset.price = price;
};

let storeSearchQuery = '';
let storeCategoryFilter = 'all';

function renderStore() {
  const bannerEl = document.getElementById('reseller-banner');
  if (bannerEl) isReseller() ? bannerEl.classList.remove('hidden') : bannerEl.classList.add('hidden');

  const grid = document.getElementById('product-grid-store');
  if (!grid) return;

  // Filter: active products only for non-admins, then search+category
  let visible = products.filter(p => isAdmin() || p.is_active !== false);

  if (storeSearchQuery) {
    const q = storeSearchQuery.toLowerCase();
    visible = visible.filter(p =>
      p.name.toLowerCase().includes(q) ||
      (p.category || '').toLowerCase().includes(q) ||
      (p.description || '').toLowerCase().includes(q)
    );
  }
  if (storeCategoryFilter !== 'all') {
    visible = visible.filter(p => (p.category || '').toLowerCase() === storeCategoryFilter.toLowerCase());
  }

  // Populate category filter dropdown
  const catSelect = document.getElementById('store-category-filter');
  if (catSelect) {
    const cats = [...new Set(products.filter(p => isAdmin() || p.is_active !== false).map(p => p.category).filter(Boolean))];
    const currentVal = catSelect.value;
    catSelect.innerHTML = `<option value="all">All Categories</option>` +
      cats.map(c => `<option value="${c}" ${currentVal === c ? 'selected' : ''}>${c}</option>`).join('');
  }

  if (visible.length === 0) {
    grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:5rem 2rem;color:var(--text-muted);">
      <div style="font-size:3.5rem;margin-bottom:1.25rem;opacity:.4;">🔍</div>
      <p style="font-size:1rem;">${products.length === 0 ? 'No products available yet.' : 'No products match your search.'}</p>
    </div>`;
    return;
  }

  const balance = currentUser?.profile?.balance ?? 0;

  grid.innerHTML = visible.map((p, i) => {
    const useDuration  = hasDurationPricing(p);
    const durIdx       = activeDuration[p.id] ?? 0;
    const displayPrice = getActivePrice(p);
    const basePrice    = isReseller() ? p.reseller_price : p.price;
    const discount     = Math.round((1 - p.reseller_price / p.price) * 100);

    /* --- Duration Tabs --- */
    const durationTabsHtml = useDuration
      ? `<div class="duration-tabs">${DURATION_LABELS.map((lbl, idx) =>
          `<div class="duration-tab ${idx === durIdx ? 'active' : ''}"
               onclick="setDuration('${p.id}', ${idx})">${lbl}</div>`
        ).join('')}</div>`
      : '';

    /* --- Price block --- */
    let priceHtml;
    if (isReseller()) {
      priceHtml = `
        <div class="price-block">
          <span class="price-reseller">$${Number(displayPrice).toLocaleString()}</span>
          ${useDuration ? `<span class="price-per">/ ${DURATION_MONTHS[durIdx]} month${DURATION_MONTHS[durIdx]>1?'s':''}</span>` : ''}
          <span class="price-original">$${Number(basePrice).toLocaleString()}</span>
        </div>
        <span class="price-discount-tag">${discount}% off</span>`;
    } else {
      priceHtml = `
        <div class="price-block">
          <span class="price-main">$${Number(displayPrice).toLocaleString()}</span>
          ${useDuration ? `<span class="price-per">/ ${DURATION_MONTHS[durIdx]} month${DURATION_MONTHS[durIdx]>1?'s':''}</span>` : ''}
        </div>`;
    }

    /* --- Stock badge --- */
    const stockBadge = p.has_stock
      ? p.stock_count > 0
        ? `<span class="badge-cat badge-stock-in">✓ In Stock</span>`
        : `<span class="badge-cat badge-stock-out">✕ Out</span>`
      : '';

    /* --- Admin disabled badge --- */
    const disabledBadge = isAdmin() && p.is_active === false
      ? `<span class="badge-cat" style="background:rgba(220,53,69,.15);color:#dc3545;border:1px solid rgba(220,53,69,.3);">● Disabled</span>`
      : '';

    /* --- Image or Emoji placeholder --- */
    const imgHtml = p.image_url
      ? `<img src="${p.image_url}" alt="${p.name}" style="width:100%;height:100%;object-fit:cover;transition:transform .4s;">`
      : `<div class="product-img-placeholder" style="background:linear-gradient(135deg,${p.color}22,${p.color}08);"><span>${p.emoji}</span></div>`;

    /* --- Action button --- */
    let actionBtn = '';
    const requiresInput = !!p.input_field_label;
    if (!isLoggedIn()) {
      actionBtn = `<button class="btn btn-ghost btn-sm" onclick="navigate('login')">Login to Buy</button>`;
    } else if (p.has_stock && p.stock_count <= 0) {
      actionBtn = `<button class="btn btn-secondary btn-sm" disabled style="opacity:.5;cursor:not-allowed;">Out of Stock</button>`;
    } else if (balance < displayPrice) {
      actionBtn = `<button class="btn btn-sm" onclick="navigate('topup');renderTopup()" style="background:var(--gold-dim);border:1px solid var(--border-gold);color:var(--gold-light);">+ Top Up Balance</button>`;
    } else {
      actionBtn = `<button class="btn btn-primary btn-sm" onclick="openOrderModal('${p.id}')">Order Now →</button>`;
    }

    return `
      <div class="product-card reveal" id="card-${p.id}" style="transition-delay:${i * 0.06}s;${p.is_active === false ? 'opacity:.6;' : ''}">
        <div class="product-img-wrap">
          ${imgHtml}
          <div class="product-img-badge">
            <span class="badge-cat">${p.category}</span>
            ${stockBadge}${disabledBadge}
          </div>
        </div>
        <div class="product-info">
          <div class="product-name">${p.name}</div>
          <div class="product-desc">${p.description}</div>
          ${durationTabsHtml}
          <div class="product-footer">
            <div style="display:flex;flex-direction:column;gap:.2rem;">${priceHtml}</div>
            ${actionBtn}
          </div>
        </div>
      </div>`;
  }).join('');

  // Trigger scroll reveal for newly rendered cards
  setTimeout(initScrollReveal, 50);
}
window.renderStore = renderStore;

window.filterStore = function() {
  storeSearchQuery = document.getElementById('store-search')?.value?.trim() || '';
  storeCategoryFilter = document.getElementById('store-category-filter')?.value || 'all';
  renderStore();
};




/* ============================================================
   ORDER MODAL
   ============================================================ */
window.openOrderModal = function (productId) {
  const p = products.find(x => x.id === productId);
  if (!p) return;
  const price = getActivePrice(p);
  const balance = currentUser?.profile?.balance ?? 0;

  const modal = document.getElementById('order-modal');
  document.getElementById('order-modal-emoji').textContent  = p.emoji;
  document.getElementById('order-modal-product-name').textContent = p.name;
  document.getElementById('order-modal-price').textContent  = '$' + Number(price).toLocaleString();
  document.getElementById('order-modal-balance').textContent = '$' + Number(balance).toFixed(2);
  document.getElementById('order-input-label').textContent  = p.input_field_label || 'Your Info';
  document.getElementById('order-input-field').placeholder  = p.input_field_placeholder || 'Enter your details';
  document.getElementById('order-input-field').value = '';
  document.getElementById('order-submit-error').classList.add('hidden');

  const phoneGroup = document.getElementById('order-phone-group');
  if (phoneGroup) {
    if (!currentUser.profile.phone) {
      phoneGroup.style.display = 'block';
    } else {
      phoneGroup.style.display = 'none';
    }
  }

  const useDuration = hasDurationPricing(p);
  const durIdx = activeDuration[productId] ?? 0;
  const durationKey = useDuration ? ['1m', '3m', '6m', '1y'][durIdx] : null;

  modal.dataset.productId    = p.id;
  modal.dataset.productPrice = price;
  modal.dataset.inputLabel   = p.input_field_label || 'Your Info';
  modal.dataset.productName  = p.name;
  modal.dataset.productEmoji = p.emoji;
  modal.dataset.durationKey  = durationKey || '';

  document.getElementById('order-modal-overlay').classList.add('open');
  document.body.style.overflow = 'hidden';
  setTimeout(() => document.getElementById('order-input-field').focus(), 100);
};
window.closeOrderModal = function () {
  document.getElementById('order-modal-overlay').classList.remove('open');
  document.body.style.overflow = '';
};

function initOrderForm() {
  document.getElementById('order-form').addEventListener('submit', async e => {
    e.preventDefault();
    const modal  = document.getElementById('order-modal');
    const errEl  = document.getElementById('order-submit-error');
    errEl.classList.add('hidden');
    const userInput = document.getElementById('order-input-field').value.trim();
    if (!userInput) { errEl.textContent = '⚠️ Please fill in the required field.'; errEl.classList.remove('hidden'); return; }

    const phoneGroup = document.getElementById('order-phone-group');
    if (phoneGroup && phoneGroup.style.display !== 'none') {
      const countryCode = document.getElementById('order-country-code').value;
      const phoneVal = document.getElementById('order-phone').value.trim();
      if (!phoneVal) { errEl.textContent = '⚠️ Please provide a phone number.'; errEl.classList.remove('hidden'); return; }
      
      const newPhone = countryCode + ' ' + phoneVal;
      const { error } = await supabase.from('profiles').update({ phone: newPhone }).eq('id', currentUser.id);
      if (error) { errEl.textContent = '❌ Failed to save phone number.'; errEl.classList.remove('hidden'); return; }
      currentUser.profile.phone = newPhone;
    }

    const btn = e.target.querySelector('[type="submit"]');
    btn.disabled = true; btn.textContent = 'Placing order…';

    try {
      const durationKey = modal.dataset.durationKey || null;

      const result = await placeOrder({
        productId:  modal.dataset.productId,
        userInput,
        inputLabel: modal.dataset.inputLabel,
        price:      parseFloat(modal.dataset.productPrice),
        durationKey: durationKey
      });

      // Update local balance
      if (currentUser) currentUser.profile.balance = result.new_balance ?? (currentUser.profile.balance - parseFloat(modal.dataset.productPrice));
      refreshAllNavbars();

      // Refresh product list (updates stock count)
      products = await fetchProducts();
      
      // Low stock telegram alert (Trigger when only 1 left!)
      const pUpdate = products.find(x => x.id === modal.dataset.productId);
      if (pUpdate && pUpdate.has_stock && pUpdate.stock_count < 2) {
        sendTelegramNotification(`⚠️ <b>CRITICAL LOW STOCK ALERT</b> ⚠️\n\n<b>${pUpdate.name}</b> only has <b>${pUpdate.stock_count}</b> items left in stock!\n\nPlease restock immediately.`);
      }

      renderStore();
      window.closeOrderModal();

      // Show success modal with the stock content
      showSuccessModal({
        emoji:        modal.dataset.productEmoji,
        productName:  modal.dataset.productName,
        stockContent: result.stock_content,
        newBalance:   currentUser.profile.balance,
        orderId:      result.order_id
      });

      // Send Telegram notification (fire and forget)
      sendTelegramNotification({
        productName:  result.product_name,
        userName:     currentUser.profile.name,
        userEmail:    currentUser.email,
        inputLabel:   modal.dataset.inputLabel,
        userInput,
        stockContent: result.stock_content,
        price:        modal.dataset.productPrice
      });

    } catch (err) {
      console.error(err);
      if (err.message?.includes('OUT_OF_STOCK')) {
        errEl.innerHTML = `<div style="background:var(--danger);color:white;padding:1.5rem;border-radius:8px;font-size:1.1rem;margin-bottom:1rem;text-align:left;">
          <b>🚨 ORDER BLOCKED BY DATABASE 🚨</b><br><br>
          You are trying to place an order for a service, but your Database is still running the old rules that look for physical stock!<br><br>
          <b>To fix this immediately:</b><br>
          1. Go to your Supabase Dashboard<br>
          2. Click "SQL Editor" on the left menu<br>
          3. Paste and run the <code>update_place_order.sql</code> file I provided earlier.<br><br>
          <i>(Until you do this, ALL stockless orders will silently fail, which is why Telegram isn't receiving them!)</i>
        </div>`;
      } else {
        const msg = err.message?.includes('INSUFFICIENT_BALANCE')
          ? '❌ Insufficient balance. Please contact admin to top up.'
          : '❌ ' + (err.message || 'Order failed. Please try again.');
        errEl.textContent = msg;
      }
      errEl.classList.remove('hidden');
    }
    btn.disabled = false; btn.textContent = 'Confirm Order';
  });
}

/* ============================================================
   SUCCESS MODAL — shows stock content on-screen after order
   ============================================================ */
function showSuccessModal({ emoji, productName, stockContent, newBalance, orderId }) {
  document.getElementById('success-emoji').textContent       = emoji;
  document.getElementById('success-product-name').textContent = productName;
  document.getElementById('success-order-id').textContent    = orderId ? orderId.slice(0, 8).toUpperCase() : '—';
  document.getElementById('success-new-balance').textContent = '$' + Number(newBalance ?? 0).toFixed(2);
  
  const contentBox = document.getElementById('success-content-box');
  if (stockContent && (stockContent.startsWith('http://') || stockContent.startsWith('https://'))) {
    contentBox.innerHTML = `<a href="${stockContent}" target="_blank" class="btn btn-primary" style="display:inline-block; margin-bottom:.5rem;">Open Link ↗</a><br><span style="font-size:0.8rem;color:var(--text-muted);">${stockContent}</span>`;
  } else {
    contentBox.textContent = stockContent || '—';
  }
  
  document.getElementById('success-modal-overlay').classList.add('open');
  document.body.style.overflow = 'hidden';
}
window.closeSuccessModal = function () {
  document.getElementById('success-modal-overlay').classList.remove('open');
  document.body.style.overflow = '';
};
window.copyStockContent = function () {
  const text = document.getElementById('success-content-box').textContent;
  navigator.clipboard.writeText(text).then(() => toast('Copied to clipboard! 📋', 'success'));
};

/* ============================================================
   CART
   ============================================================ */
function saveCart() { localStorage.setItem('nm_cart', JSON.stringify(cart)); }
window.addToCart = function (btn) {
  cart.push({ pid: btn.dataset.pid, name: btn.dataset.name, price: parseFloat(btn.dataset.price), emoji: btn.dataset.emoji });
  saveCart(); renderCart();
  toast(btn.dataset.emoji + ' ' + btn.dataset.name + ' added!', 'success');
  document.querySelectorAll('.cart-badge').forEach(b => { b.style.transform = 'scale(1.6)'; setTimeout(() => b.style.transform = '', 200); });
};
window.removeFromCart = function (i) { cart.splice(i, 1); saveCart(); renderCart(); };

function renderCart() {
  document.querySelectorAll('.cart-badge').forEach(b => b.textContent = cart.length);
  const body  = document.getElementById('cart-body');
  const total = document.getElementById('cart-total-amount');
  if (!body) return;
  body.innerHTML = cart.length === 0
    ? `<div class="cart-empty"><div class="cart-empty-icon">🛒</div><p>Your cart is empty</p></div>`
    : cart.map((item, i) => `
        <div class="cart-item-card">
          <span class="cart-item-emoji">${item.emoji}</span>
          <div class="cart-item-info">
            <div class="cart-item-name">${item.name}</div>
            <div class="cart-item-price">$${Number(item.price).toLocaleString()}</div>
          </div>
          <button class="btn-icon" onclick="removeFromCart(${i})">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
          </button>
        </div>`).join('');
  if (total) total.textContent = '$' + cart.reduce((s, i) => s + i.price, 0).toLocaleString();
}
function openCart() {
  document.getElementById('cart-sidebar').classList.add('open');
  document.getElementById('cart-overlay').classList.add('open');
  document.body.style.overflow = 'hidden';
}
window.openCart  = openCart;
window.closeCart = function () {
  document.getElementById('cart-sidebar').classList.remove('open');
  document.getElementById('cart-overlay').classList.remove('open');
  document.body.style.overflow = '';
};

/* ============================================================
   SCROLL REVEAL OBSERVER
   ============================================================ */
function initScrollReveal() {
  const els = document.querySelectorAll('.reveal, .reveal-left, .reveal-right, .reveal-scale');
  if (!els.length) return;
  const obs = new IntersectionObserver(entries => {
    entries.forEach(e => {
      if (e.isIntersecting) {
        e.target.classList.add('visible');
        obs.unobserve(e.target);
      }
    });
  }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
  els.forEach(el => obs.observe(el));
}

/* ============================================================
   ADMIN
   ============================================================ */
let editingProductId    = null;
let stockModalProductId = null;

async function refreshAdminPage() {
  renderNavbar('admin-nav');
  const [stats, prods] = await Promise.all([fetchProfileStats(), fetchProducts()]);
  products = prods;
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set('stat-users', stats.total); set('stat-resellers', stats.resellers);
  set('stat-clients', stats.clients); set('stat-products', products.length);
  renderAdminProducts();
  renderAdminUsers();
}
window.refreshAdminPage = refreshAdminPage;

/* ---- Products ---- */
function renderAdminProducts() {
  const tbody = document.getElementById('products-tbody');
  if (!tbody) return;
  tbody.innerHTML = products.length === 0
    ? `<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:2rem;">No products yet.</td></tr>`
    : products.map(p => `
        <tr style="${p.is_active === false ? 'opacity:.55;' : ''}">
          <td><span style="font-size:1.5rem;">${p.emoji}</span></td>
          <td><strong>${p.name}</strong><br><small style="color:var(--text-muted)">${p.category}</small></td>
          <td style="color:var(--text-muted);font-size:.83rem;max-width:150px;">${(p.description || '').slice(0, 50)}…</td>
          <td><strong>$${Number(p.price).toLocaleString()}</strong></td>
          <td><strong style="color:var(--accent);">$${Number(p.reseller_price).toLocaleString()}</strong></td>
          <td>${p.has_stock
            ? `<span style="color:${p.stock_count > 0 ? (p.stock_count < 5 ? 'var(--danger)' : 'var(--accent)') : 'var(--danger)'};font-weight:700;">
                 ${p.stock_count > 0 ? (p.stock_count < 5 ? '⚠️ LOW STOCK (' + p.stock_count + ')' : '✅ ' + p.stock_count) : '❌ 0'}
               </span>
               <button class="btn btn-secondary btn-sm" style="margin-left:.5rem;" onclick="openStockModal('${p.id}')">Manage</button>`
            : `<span style="color:var(--text-dim);">—</span>`}</td>
          <td>
            <button class="btn btn-sm" style="${p.is_active === false ? 'background:rgba(16,217,160,.12);color:var(--accent);border:1px solid var(--accent);' : 'background:rgba(220,53,69,.12);color:#dc3545;border:1px solid rgba(220,53,69,.35);'}" onclick="handleToggleProduct('${p.id}', ${p.is_active !== false})">
              ${p.is_active === false ? '▶ Enable' : '⏸ Disable'}
            </button>
          </td>
          <td class="td-actions">
            <button class="btn btn-secondary btn-sm" onclick="openEditProduct('${p.id}')">✏️ Edit</button>
            <button class="btn btn-danger btn-sm" onclick="handleDeleteProduct('${p.id}')">Del</button>
          </td>
        </tr>`).join('');
}

/* ---- Stock Modal ---- */
window.openStockModal = async function (productId) {
  stockModalProductId = productId;
  const p = products.find(x => x.id === productId);
  document.getElementById('stock-modal-product-name').textContent = p?.name || '';
  document.getElementById('stock-new-content').value = '';

  const selector = document.getElementById('stock-pool-selector');
  if (selector) {
    let opts = `<option value="shared">Shared Pool</option>`;
    let hasIndividual = false;
    if (p.stock_type_1m === 'individual') { opts += `<option value="1m">1 Month Pool</option>`; hasIndividual = true; }
    if (p.stock_type_3m === 'individual') { opts += `<option value="3m">3 Months Pool</option>`; hasIndividual = true; }
    if (p.stock_type_6m === 'individual') { opts += `<option value="6m">6 Months Pool</option>`; hasIndividual = true; }
    if (p.stock_type_1y === 'individual') { opts += `<option value="1y">1 Year Pool</option>`; hasIndividual = true; }
    selector.innerHTML = opts;
    selector.value = 'shared';
    selector.style.display = hasIndividual ? 'inline-block' : 'none';
  }

  document.getElementById('stock-modal-overlay').classList.add('open');
  document.body.style.overflow = 'hidden';
  await renderStockItems();
};
window.closeStockModal = function () {
  document.getElementById('stock-modal-overlay').classList.remove('open');
  document.body.style.overflow = '';
};

async function renderStockItems() {
  const tbody = document.getElementById('stock-items-tbody');
  if (!tbody) return;
  const selectedPool = document.getElementById('stock-pool-selector')?.value || 'shared';
  tbody.innerHTML = `<tr><td colspan="4" style="text-align:center;padding:1.5rem;"><div class="spinner" style="margin:auto;"></div></td></tr>`;
  try {
    const items = await fetchStockItems(stockModalProductId, selectedPool);
    const avail = items.filter(i => !i.is_used).length;
    document.getElementById('stock-count-info').textContent = avail + ' available / ' + items.length + ' total';
    tbody.innerHTML = items.length === 0
      ? `<tr><td colspan="4" style="text-align:center;color:var(--text-muted);padding:1.5rem;">No stock added yet.</td></tr>`
      : items.map(item => `
          <tr style="${item.is_used ? 'opacity:.6;' : ''}">
            <td style="font-family:monospace;font-size:.82rem;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${item.content}">${item.content}</td>
            <td><span style="color:${item.is_used ? 'var(--danger)' : 'var(--accent)'};font-weight:600;">${item.is_used ? 'Used' : 'Available'}</span></td>
            <td style="color:var(--text-muted);font-size:.82rem;">${item.is_used ? new Date(item.used_at).toLocaleDateString() : '—'}</td>
            <td><button class="btn btn-danger btn-sm" onclick="handleDeleteStockItem('${item.id}')">Delete</button></td>
          </tr>`).join('');
  } catch (e) {
    tbody.innerHTML = `<tr><td colspan="4" style="color:var(--danger);padding:1rem;">${e.message}</td></tr>`;
  }
}
window.renderStockItems = renderStockItems;

window.handleDeleteStockItem = async function (id) {
  if (!confirm('Delete this stock item?')) return;
  try {
    await deleteStockItem(id);
    toast('Deleted.', 'info');
    products = await fetchProducts(); renderAdminProducts();
    await renderStockItems();
  } catch (e) { toast('Error: ' + e.message, 'error'); }
};

function initStockForm() {
  document.getElementById('stock-add-form').addEventListener('submit', async e => {
    e.preventDefault();
    const ta  = document.getElementById('stock-new-content');
    const btn = e.target.querySelector('[type="submit"]');
    btn.disabled = true; btn.textContent = 'Adding…';
    try {
      const lines = ta.value.split('\n');
      const selectedPool = document.getElementById('stock-pool-selector')?.value || 'shared';
      await addStockItems(stockModalProductId, lines, selectedPool);
      toast(lines.filter(l => l.trim()).length + ' item(s) added ✅', 'success');
      ta.value = '';
      products = await fetchProducts(); renderAdminProducts();
      await renderStockItems();
    } catch (e) { toast('Error: ' + e.message, 'error'); }
    btn.disabled = false; btn.textContent = 'Add Stock';
  });
}

/* ---- Orders ---- */
async function renderAdminOrders(userId = null) {
  const tbody = document.getElementById('orders-tbody');
  if (!tbody) return;
  let orders = await fetchAllOrders();
  
  if (userId) {
    orders = orders.filter(o => o.user_id === userId);
    document.getElementById('admin-orders-title').innerHTML = `Orders <button class="btn btn-ghost btn-sm" style="margin-left:.5rem;" onclick="renderAdminOrders()">Show All</button>`;
  } else {
    document.getElementById('admin-orders-title').textContent = 'Orders';
  }

  tbody.innerHTML = orders.length === 0
    ? `<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:2rem;">No orders yet.</td></tr>`
    : orders.map(o => {
        const credHtml = o.stock_item_id 
          ? `<div style="font-family:monospace;font-size:.75rem;background:var(--surface-2);padding:.2rem .4rem;border-radius:4px;color:var(--accent);border:1px solid var(--border-subtle);display:inline-block;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${o.stock_content}">${o.stock_content || ''}</div>`
          : '<span style="color:var(--text-muted);font-size:.75rem;">Manual</span>';
        
        return `
        <tr>
          <td style="font-family:monospace;font-size:.78rem;color:var(--text-muted);">${o.id.slice(0,8)}…</td>
          <td><strong>${o.product_name}</strong><br><small style="color:var(--text-muted);">$${Number(o.price || 0).toLocaleString()}</small></td>
          <td><strong>${o.user_name || '—'}</strong><br><small style="color:var(--text-muted);">${o.user_email || '—'}</small></td>
          <td><span style="color:var(--text-muted);font-size:.82rem;">${o.input_label || '—'}:</span><br><strong style="color:var(--primary-light);">${o.user_input || '—'}</strong></td>
          <td>${credHtml}</td>
          <td><span style="background:rgba(16,217,160,.12);color:var(--accent);border:1px solid var(--accent);border-radius:50px;padding:.2rem .65rem;font-size:.72rem;font-weight:700;">${o.status}</span></td>
          <td style="color:var(--text-muted);font-size:.82rem;">${new Date(o.created_at).toLocaleString()}</td>
        </tr>`;
      }).join('');
}

/* ---- Users (with balance) ---- */
async function renderAdminUsers(filter = '') {
  let users = await fetchAllUsers();
  if (filter) { const f = filter.toLowerCase(); users = users.filter(u => u.name.toLowerCase().includes(f)); }
  const tbody = document.getElementById('users-tbody');
  if (!tbody) return;

  const roleOpts = role => ['client', 'reseller'].map(r =>
    `<option value="${r}" ${role === r ? 'selected' : ''}>${r.charAt(0).toUpperCase() + r.slice(1)}</option>`
  ).join('');

  tbody.innerHTML = users.length === 0
    ? `<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:2rem;">No users found.</td></tr>`
    : users.map(u => `
        <tr>
          <td>
            <div style="display:flex;align-items:center;gap:.75rem;">
              <div style="width:34px;height:34px;border-radius:50%;background:linear-gradient(135deg,var(--primary),var(--primary-light));display:flex;align-items:center;justify-content:center;font-weight:700;font-size:.8rem;color:white;flex-shrink:0;">
                ${u.name.split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2)}
              </div>
              <strong>${u.name}</strong>
            </div>
          </td>
          <td style="color:var(--text-muted);font-size:.83rem;">${u.id.slice(0, 8)}…</td>
          <td>
            <select class="form-control" style="padding:.4rem .75rem;font-size:.85rem;width:auto;"
                    onchange="handleChangeRole('${u.id}', this.value)">
              ${roleOpts(u.role)}
            </select>
          </td>
          <td>
            <div style="display:flex;align-items:center;gap:.5rem;">
              <span style="color:var(--accent);font-weight:700;">$</span>
              <input type="number" id="bal-${u.id}" class="form-control"
                     style="width:110px;padding:.35rem .6rem;font-size:.88rem;"
                     value="${Number(u.balance || 0).toFixed(2)}" min="0" step="0.01">
              <button class="btn btn-accent btn-sm" onclick="handleSetBalance('${u.id}')">Set</button>
            </div>
          </td>
          <td style="color:var(--text-muted);font-size:.83rem;">${new Date(u.created_at).toLocaleDateString()}</td>
          <td>
            <div style="display:flex;gap:.4rem;align-items:center;">
              <input type="text" id="note-${u.id}" class="form-control" style="padding:.3rem .6rem;font-size:.8rem;width:140px;" placeholder="Admin note…" value="${(u.admin_note || '').replace(/"/g, '&quot;')}">
              <button class="btn btn-secondary btn-sm" onclick="handleSaveNote('${u.id}')">Save</button>
            </div>
          </td>
          <td class="td-actions">
            <button class="btn btn-secondary btn-sm" onclick="viewUserOrders('${u.id}')">History</button>
            <button class="btn btn-danger btn-sm" onclick="handleDeleteUser('${u.id}')">Delete</button>
          </td>
        </tr>`).join('');
}
window.renderAdminUsers = renderAdminUsers;

window.viewUserOrders = function(userId) {
  switchAdminTab('orders');
  renderAdminOrders(userId);
};

window.handleSaveNote = async function(userId) {
  const input = document.getElementById('note-' + userId);
  const note = input?.value?.trim() || '';
  try {
    await saveUserNote(userId, note);
    toast('Note saved ✅', 'success');
  } catch(e) { toast('Error: ' + e.message, 'error'); }
};

window.handleToggleProduct = async function(productId, currentlyActive) {
  try {
    await updateProduct(productId, { is_active: !currentlyActive });
    products = await fetchProducts();
    renderAdminProducts();
    renderStore();
    toast(currentlyActive ? 'Product disabled — hidden from store ✅' : 'Product enabled — visible in store ✅', 'success');
  } catch(e) { toast('Error: ' + e.message, 'error'); }
};

window.handleChangeRole = async function (userId, newRole) {
  try {
    await changeUserRole(userId, newRole);
    toast('Role updated to ' + newRole + ' ✅', 'success');
    const stats = await fetchProfileStats();
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('stat-users', stats.total); set('stat-resellers', stats.resellers); set('stat-clients', stats.clients);
  } catch (e) { toast('Error: ' + e.message, 'error'); }
};

window.handleSetBalance = async function (userId) {
  const input = document.getElementById('bal-' + userId);
  const val   = parseFloat(input?.value);
  if (isNaN(val) || val < 0) { toast('Enter a valid balance amount.', 'error'); return; }
  try {
    await setUserBalance(userId, val);
    toast('Balance set to $' + val.toFixed(2) + ' ✅', 'success');
  } catch (e) { toast('Error: ' + e.message, 'error'); }
};

window.handleDeleteUser = async function (userId) {
  if (!confirm('Delete this user permanently?')) return;
  try {
    await deleteUser(userId);
    toast('User deleted.', 'info');
    await renderAdminUsers();
    const stats = await fetchProfileStats();
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('stat-users', stats.total); set('stat-resellers', stats.resellers); set('stat-clients', stats.clients);
  } catch (e) { toast('Error: ' + e.message, 'error'); }
};

/* ---- Product form ---- */
window.openAddProduct = function () {
  editingProductId = null;
  document.getElementById('product-modal-title').textContent = 'Add Product';
  document.getElementById('product-form').reset();
  const imgPrev = document.getElementById('prod-image-preview');
  if (imgPrev) imgPrev.style.display = 'none';
  
  // Clear all duration inputs and reset stock tracking
  const durIds = [
    'prod-price-1m','prod-price-3m','prod-price-6m','prod-price-1y',
    'prod-reseller-price-1m','prod-reseller-price-3m','prod-reseller-price-6m','prod-reseller-price-1y'
  ];
  durIds.forEach(id => {
    const el = document.getElementById(id); if (el) el.value = '';
  });
  ['1m','3m','6m','1y'].forEach(key => {
    const el = document.getElementById('prod-stock-' + key);
    if (el) el.value = 'shared';
  });
  
  document.getElementById('stock-fields-row').style.display = 'none';
  document.getElementById('product-modal').classList.add('open');
};
window.openEditProduct = function (id) {
  const p = products.find(x => x.id === id); if (!p) return;
  editingProductId = id;
  document.getElementById('product-modal-title').textContent    = 'Edit Product';
  document.getElementById('prod-name').value                    = p.name;
  document.getElementById('prod-category').value                = p.category;
  document.getElementById('prod-desc').value                    = p.description;
  document.getElementById('prod-price').value                   = p.price;
  document.getElementById('prod-reseller-price').value          = p.reseller_price;
  document.getElementById('prod-emoji').value                   = p.emoji;
  const imgUrlEl = document.getElementById('prod-image-url');
  const imgPrevEl = document.getElementById('prod-image-preview');
  const imgFileEl = document.getElementById('prod-image-file');
  if (imgUrlEl) imgUrlEl.value = p.image_url || '';
  if (imgFileEl) imgFileEl.value = ''; // clear file input
  if (imgPrevEl) { imgPrevEl.src = p.image_url || ''; imgPrevEl.style.display = p.image_url ? 'block' : 'none'; }
  if (document.getElementById('prod-price-1m')) document.getElementById('prod-price-1m').value = p.price_1m || '';
  if (document.getElementById('prod-price-3m')) document.getElementById('prod-price-3m').value = p.price_3m || '';
  if (document.getElementById('prod-price-6m')) document.getElementById('prod-price-6m').value = p.price_6m || '';
  if (document.getElementById('prod-price-1y')) document.getElementById('prod-price-1y').value = p.price_1y || '';
  
  if (document.getElementById('prod-reseller-price-1m')) document.getElementById('prod-reseller-price-1m').value = p.reseller_price_1m || '';
  if (document.getElementById('prod-reseller-price-3m')) document.getElementById('prod-reseller-price-3m').value = p.reseller_price_3m || '';
  if (document.getElementById('prod-reseller-price-6m')) document.getElementById('prod-reseller-price-6m').value = p.reseller_price_6m || '';
  if (document.getElementById('prod-reseller-price-1y')) document.getElementById('prod-reseller-price-1y').value = p.reseller_price_1y || '';
  
  if (document.getElementById('prod-stock-1m')) document.getElementById('prod-stock-1m').value = p.stock_type_1m || 'shared';
  if (document.getElementById('prod-stock-3m')) document.getElementById('prod-stock-3m').value = p.stock_type_3m || 'shared';
  if (document.getElementById('prod-stock-6m')) document.getElementById('prod-stock-6m').value = p.stock_type_6m || 'shared';
  if (document.getElementById('prod-stock-1y')) document.getElementById('prod-stock-1y').value = p.stock_type_1y || 'shared';
  document.getElementById('prod-has-stock').checked             = !!p.has_stock;
  document.getElementById('prod-requires-input').checked        = !!p.input_field_label;
  document.getElementById('prod-input-label').value             = p.input_field_label || '';
  document.getElementById('prod-input-placeholder').value       = p.input_field_placeholder || '';
  document.getElementById('stock-fields-row').style.display     = p.input_field_label ? 'grid' : 'none';
  document.getElementById('product-modal').classList.add('open');
};
window.closeProductModal = function () { document.getElementById('product-modal').classList.remove('open'); };
window.handleDeleteProduct = async function (id) {
  if (!confirm('Delete this product?')) return;
  try { await deleteProduct(id); toast('Deleted.', 'info'); products = await fetchProducts(); renderAdminProducts(); renderStore(); }
  catch (e) { toast('Error: ' + e.message, 'error'); }
};

function initProductForm() {
  document.getElementById('prod-requires-input').addEventListener('change', e => {
    document.getElementById('stock-fields-row').style.display = e.target.checked ? 'grid' : 'none';
  });
  
  // Image preview
  const imgInput = document.getElementById('prod-image-url');
  const imgFile = document.getElementById('prod-image-file');
  const imgPreview = document.getElementById('prod-image-preview');
  
  const updatePreview = (url) => {
    if (url) {
      imgPreview.src = url;
      imgPreview.style.display = 'block';
    } else {
      imgPreview.style.display = 'none';
    }
  };

  if (imgInput && imgPreview) {
    imgInput.addEventListener('input', () => updatePreview(imgInput.value.trim()));
  }
  if (imgFile && imgPreview) {
    imgFile.addEventListener('change', () => {
      if (imgFile.files && imgFile.files[0]) {
        updatePreview(URL.createObjectURL(imgFile.files[0]));
      }
    });
  }

  document.getElementById('product-form').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = e.target.querySelector('[type="submit"]');
    btn.disabled = true; btn.textContent = 'Saving…';
    const hasStock = document.getElementById('prod-has-stock').checked;
    const requiresInput = document.getElementById('prod-requires-input').checked;
    
    // Parse duration prices
    const parsePrice = id => { const v = parseFloat(document.getElementById(id)?.value); return isNaN(v) ? null : v; };
    
    const payload = {
      name:                    document.getElementById('prod-name').value.trim(),
      category:                document.getElementById('prod-category').value.trim() || 'General',
      description:             document.getElementById('prod-desc').value.trim(),
      price:                   parseFloat(document.getElementById('prod-price').value) || parseFloat(document.getElementById('prod-price-1m')?.value) || 0,
      reseller_price:          parseFloat(document.getElementById('prod-reseller-price').value) || parseFloat(document.getElementById('prod-reseller-price-1m')?.value) || 0,
      emoji:                   document.getElementById('prod-emoji').value.trim() || '📦',
      color:                   randomColor(),
      has_stock:               hasStock,
      input_field_label:       requiresInput ? document.getElementById('prod-input-label').value.trim() : '',
      input_field_placeholder: requiresInput ? document.getElementById('prod-input-placeholder').value.trim() : '',
      price_1m: parsePrice('prod-price-1m'),
      price_3m: parsePrice('prod-price-3m'),
      price_6m: parsePrice('prod-price-6m'),
      price_1y: parsePrice('prod-price-1y'),
      reseller_price_1m: parsePrice('prod-reseller-price-1m'),
      reseller_price_3m: parsePrice('prod-reseller-price-3m'),
      reseller_price_6m: parsePrice('prod-reseller-price-6m'),
      reseller_price_1y: parsePrice('prod-reseller-price-1y'),
      stock_type_1m: document.getElementById('prod-stock-1m')?.value || 'shared',
      stock_type_3m: document.getElementById('prod-stock-3m')?.value || 'shared',
      stock_type_6m: document.getElementById('prod-stock-6m')?.value || 'shared',
      stock_type_1y: document.getElementById('prod-stock-1y')?.value || 'shared',
    };
    
    if (!payload.name || !payload.description) {
      toast('Please fill in all required fields.', 'error'); btn.disabled = false; btn.textContent = 'Save Product'; return;
    }
    
    try {
      // 1. Handle Image Upload if a file was selected
      if (imgFile && imgFile.files && imgFile.files.length > 0) {
        btn.textContent = 'Uploading Image…';
        const file = imgFile.files[0];
        const ext = file.name.split('.').pop();
        const fileName = `${Date.now()}_${Math.random().toString(36).substring(7)}.${ext}`;
        
        const { data: uploadData, error: uploadError } = await supabase.storage.from('product-images').upload(fileName, file);
        if (uploadError) throw new Error(uploadError.message || 'Image Upload failed. Did you run the SQL script to create the bucket?');
        
        const { data: publicUrlData } = supabase.storage.from('product-images').getPublicUrl(fileName);
        payload.image_url = publicUrlData.publicUrl;
      } else {
        payload.image_url = imgInput?.value.trim() || null;
      }

      // 2. Save product
      btn.textContent = 'Saving…';
      if (editingProductId) { await updateProduct(editingProductId, payload); toast('Updated ✅', 'success'); }
      else { await insertProduct(payload); toast('Product added ✅', 'success'); }
      
      window.closeProductModal(); products = await fetchProducts(); renderAdminProducts(); renderStore();
    } catch (e) { toast('Error: ' + e.message, 'error'); }
    btn.disabled = false; btn.textContent = 'Save Product';
  });
}

function randomColor() {
  const c = ['#7c3aed','#10b981','#f59e0b','#3b82f6','#ef4444','#ec4899'];
  return c[Math.floor(Math.random() * c.length)];
}

/* ---- Settings ---- */
function renderAdminSettings() {
  // Populate WhatsApp field from saved config
  const waInput = document.getElementById('wa-number');
  if (waInput) waInput.value = whatsappCfg.number || '';
}
function initSettingsForm() {
  const btn = document.getElementById('tg-test-btn');
  if (btn) btn.addEventListener('click', async () => {
    await sendTelegramNotification({ productName: 'TEST PRODUCT', userName: currentUser?.profile?.name || 'Admin', userEmail: currentUser?.email || 'test@test.com', inputLabel: 'Input', userInput: 'Test Input', stockContent: 'email:pass', price: 0 });
    toast('Test sent! Check Telegram 📱', 'success');
  });

  // WhatsApp settings
  const waForm = document.getElementById('whatsapp-settings-form');
  if (waForm) {
    waForm.addEventListener('submit', e => {
      e.preventDefault();
      const num = document.getElementById('wa-number')?.value?.trim().replace(/[^\d+]/g, '');
      whatsappCfg = { number: num };
      localStorage.setItem('nm_whatsapp', JSON.stringify(whatsappCfg));
      updateWhatsappFab();
      toast('WhatsApp number saved ✅', 'success');
    });
  }

  const waClearBtn = document.getElementById('wa-clear-btn');
  if (waClearBtn) {
    waClearBtn.addEventListener('click', () => {
      whatsappCfg = {};
      localStorage.setItem('nm_whatsapp', '{}');
      const waInput = document.getElementById('wa-number');
      if (waInput) waInput.value = '';
      updateWhatsappFab();
      toast('WhatsApp button hidden 🙈', 'info');
    });
  }
}

function updateWhatsappFab() {
  const fab = document.getElementById('whatsapp-fab');
  if (!fab) return;
  const num = whatsappCfg?.number;
  if (num) {
    const clean = num.replace(/[^\d]/g, '');
    fab.href = 'https://wa.me/' + clean;
    fab.style.display = document.querySelector('#page-admin.active') ? 'none' : '';
  } else {
    fab.style.display = 'none';
  }
}
window.updateWhatsappFab = updateWhatsappFab;

/* ============================================================
   TOP-UP PAGE
   ============================================================ */
function renderTopup() {
  const noteEl  = document.getElementById('topup-note-email');
  const email   = currentUser?.email || 'your email';
  if (noteEl)  noteEl.textContent  = email;
  renderNavbar('topup-nav');
}
window.renderTopup = renderTopup;

window.renderOrderHistory = async function() {
  navigate('orders');
  renderNavbar('orders-nav');
  const tbody = document.getElementById('order-history-tbody');
  if (!tbody) return;
  tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;padding:2rem;"><div class="spinner" style="margin:auto;"></div></td></tr>`;
  try {
    const orders = await fetchUserOrders();
    if (orders.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:3rem;">You haven't placed any orders yet.</td></tr>`;
      return;
    }
    tbody.innerHTML = orders.map(o => {
      const credHtml = o.stock_item_id
        ? `<span style="font-family:monospace;background:var(--surface-2);padding:.25rem .6rem;border-radius:6px;font-size:.82rem;color:var(--accent);border:1px solid var(--border-subtle);">${o.stock_content || '—'}</span>`
        : `<span style="color:var(--text-muted);font-size:.82rem;">Manual Delivery</span>`;
      return `<tr>
        <td><strong>${o.product_name}</strong></td>
        <td style="color:var(--text-muted);font-size:.85rem;">${o.input_label ? o.input_label + ': ' : ''}${o.user_input || '—'}</td>
        <td>${credHtml}</td>
        <td><strong style="color:var(--accent);">$${Number(o.price || 0).toLocaleString()}</strong></td>
        <td style="color:var(--text-muted);font-size:.82rem;">${new Date(o.created_at).toLocaleDateString()}</td>
      </tr>`;
    }).join('');
  } catch(e) {
    tbody.innerHTML = `<tr><td colspan="5" style="color:var(--danger);padding:1rem;">${e.message}</td></tr>`;
  }
};


window.copyTopupField = function (text) {
  navigator.clipboard.writeText(text).then(() => toast('Copied! 📋', 'success'));
};

window.switchAdminTab = function (tab, pushHistory = true) {
  document.querySelectorAll('.admin-panel').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.admin-nav-item').forEach(n => n.classList.remove('active'));
  document.getElementById('panel-' + tab)?.classList.add('active');
  document.getElementById('tab-' + tab)?.classList.add('active');
  if (tab === 'orders') renderAdminOrders();
  if (tab === 'users') renderAdminUsers();
  if (tab === 'settings') renderAdminSettings();
  if (tab === 'netflix') renderNetflixHistory();

  if (pushHistory) {
    let path = '/admin';
    if (tab === 'users') path = '/clients';
    else if (tab !== 'overview') path = '/admin/' + tab;
    if (window.location.pathname !== path) {
      window.history.pushState({ page: 'admin', subtab: tab }, '', path);
    }
  }

  refreshAllNavbars();
};

/* ============================================================
   NETFLIX BOT
   ============================================================ */
const NETFLIX_BOT_URL = '/api/netflix';  // Vercel proxy → http://67.205.158.144:3077
const NETFLIX_API_KEY = 'naimedia-bot-key-changeme';
let netflixRuns = JSON.parse(localStorage.getItem('nm_netflix_runs') || '[]');

window.runNetflixBot = async function () {
  const profileName = document.getElementById('nf-profile-name').value.trim();
  const password = document.getElementById('nf-password').value;
  const cookiesRaw = document.getElementById('nf-cookies').value.trim();
  const resultEl = document.getElementById('nf-result');
  const btn = document.getElementById('nf-run-btn');

  if (!profileName || !cookiesRaw || !password) {
    toast('Please fill in all fields', 'error');
    return;
  }

  // Validate cookies JSON
  let cookies;
  try {
    cookies = JSON.parse(cookiesRaw);
    if (!Array.isArray(cookies)) throw new Error('Cookies must be a JSON array');
  } catch (e) {
    toast('Invalid cookies JSON: ' + e.message, 'error');
    return;
  }

  btn.disabled = true;
  btn.innerHTML = '<div class="spinner" style="width:18px;height:18px;border-width:2px;margin:auto;"></div> Running Bot...';

  try {
    // Step 1: Start the bot (returns immediately with runId)
    const startRes = await fetch(NETFLIX_BOT_URL + '/rename-profile', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': NETFLIX_API_KEY
      },
      body: JSON.stringify({ cookies, profileName, password })
    });

    const startData = await startRes.json();
    if (!startData.runId) throw new Error(startData.error || 'Failed to start bot');

    const runId = startData.runId;
    console.log('Bot started, runId:', runId);

    // Step 2: Poll for results every 5 seconds
    let elapsed = 0;
    const maxWait = 180000; // 3 minutes max

    const pollResult = await new Promise((resolve, reject) => {
      const interval = setInterval(async () => {
        elapsed += 5000;

        // Update progress in UI
        const secs = Math.floor(elapsed / 1000);
        resultEl.innerHTML = `
          <div style="text-align:center;padding:2rem;">
            <div class="spinner" style="width:40px;height:40px;margin:0 auto 1rem;"></div>
            <p style="color:var(--text);font-weight:600;">Bot is running... (${secs}s)</p>
            <p style="font-size:.8rem;color:var(--text-muted);margin-top:.5rem;">Creating profile "${profileName}" and setting PIN.</p>
            <div style="background:var(--surface-2);border-radius:8px;height:6px;margin-top:1rem;overflow:hidden;">
              <div style="background:linear-gradient(90deg,var(--primary),var(--accent));height:100%;width:${Math.min(95, (elapsed / maxWait) * 100)}%;transition:width .5s;border-radius:8px;"></div>
            </div>
          </div>`;

        try {
          const statusRes = await fetch(NETFLIX_BOT_URL + '/status/' + runId);
          const statusData = await statusRes.json();

          if (statusData.status === 'done') {
            clearInterval(interval);
            resolve(statusData.result);
          } else if (statusData.status === 'error') {
            clearInterval(interval);
            reject(new Error(statusData.error || 'Bot failed'));
          } else if (elapsed >= maxWait) {
            clearInterval(interval);
            reject(new Error('Timeout — check the Bot Dashboard for status'));
          }
        } catch (pollErr) {
          // Network error during poll — keep trying
          if (elapsed >= maxWait) {
            clearInterval(interval);
            reject(new Error('Lost connection to bot'));
          }
        }
      }, 5000);
    });

    // Step 3: Show success
    const data = pollResult;
    resultEl.innerHTML = `
      <div style="background:rgba(16,217,160,.08);border:1px solid rgba(16,217,160,.25);border-radius:12px;padding:1.5rem;margin-bottom:1rem;">
        <div style="display:flex;align-items:center;gap:.5rem;margin-bottom:1rem;">
          <span style="font-size:1.5rem;">✅</span>
          <strong style="color:var(--accent);font-size:1.1rem;">Profile Created Successfully!</strong>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:1rem;">
          <div style="background:var(--surface-2);border-radius:8px;padding:1rem;">
            <div style="font-size:.75rem;color:var(--text-muted);margin-bottom:.3rem;">PROFILE NAME</div>
            <div style="font-size:1.1rem;font-weight:600;color:var(--text);">${data.profileName}</div>
          </div>
          <div style="background:var(--surface-2);border-radius:8px;padding:1rem;">
            <div style="font-size:.75rem;color:var(--text-muted);margin-bottom:.3rem;">PIN CODE</div>
            <div style="font-size:1.3rem;font-weight:700;color:var(--primary-light);letter-spacing:3px;">${data.pin}</div>
          </div>
        </div>
        <button onclick="copyText('Profile: ${data.profileName}\\nPIN: ${data.pin}')" class="btn btn-secondary" style="width:100%;margin-top:1rem;font-size:.85rem;">📋 Copy Credentials</button>
      </div>`;

    netflixRuns.unshift({
      profileName: data.profileName,
      pin: data.pin,
      time: new Date().toISOString(),
      status: 'success'
    });
    if (netflixRuns.length > 20) netflixRuns = netflixRuns.slice(0, 20);
    localStorage.setItem('nm_netflix_runs', JSON.stringify(netflixRuns));
    renderNetflixHistory();
    toast('Netflix profile created! PIN: ' + data.pin, 'success');

  } catch (err) {
    resultEl.innerHTML = `
      <div style="background:rgba(220,53,69,.08);border:1px solid rgba(220,53,69,.25);border-radius:12px;padding:1.5rem;">
        <div style="display:flex;align-items:center;gap:.5rem;margin-bottom:.75rem;">
          <span style="font-size:1.3rem;">❌</span>
          <strong style="color:#dc3545;">Bot Failed</strong>
        </div>
        <p style="font-size:.85rem;color:var(--text-muted);margin-bottom:.5rem;">${err.message}</p>
        <p style="font-size:.78rem;color:var(--text-dim);">Check the <a href="http://67.205.158.144:3078" target="_blank" style="color:var(--primary-light);">Bot Dashboard</a> for screenshots.</p>
      </div>`;

    netflixRuns.unshift({
      profileName,
      pin: null,
      time: new Date().toISOString(),
      status: 'failed',
      error: err.message
    });
    localStorage.setItem('nm_netflix_runs', JSON.stringify(netflixRuns));
    renderNetflixHistory();
    toast('Bot failed: ' + err.message, 'error');
  }

  btn.disabled = false;
  btn.textContent = '🚀 Create Profile & Set PIN';
};

function renderNetflixHistory() {
  const el = document.getElementById('nf-history');
  if (!el) return;
  if (netflixRuns.length === 0) {
    el.innerHTML = '<p style="text-align:center;padding:1rem;opacity:.5;">No runs yet.</p>';
    return;
  }
  el.innerHTML = `<div style="display:flex;flex-direction:column;gap:.5rem;">` +
    netflixRuns.map(run => {
      const time = new Date(run.time).toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' });
      const statusBadge = run.status === 'success'
        ? `<span style="background:rgba(16,217,160,.15);color:var(--accent);padding:2px 8px;border-radius:6px;font-size:.72rem;font-weight:600;">✅ SUCCESS</span>`
        : `<span style="background:rgba(220,53,69,.15);color:#dc3545;padding:2px 8px;border-radius:6px;font-size:.72rem;font-weight:600;">❌ FAILED</span>`;
      return `
        <div style="display:flex;align-items:center;justify-content:space-between;padding:.6rem .8rem;background:var(--surface-2);border-radius:8px;border:1px solid var(--border-subtle);">
          <div style="display:flex;align-items:center;gap:.75rem;">
            ${statusBadge}
            <span style="font-weight:500;">👤 ${run.profileName}</span>
            ${run.pin ? `<span style="color:var(--primary-light);font-weight:600;">🔑 ${run.pin}</span>` : ''}
          </div>
          <span style="color:var(--text-dim);font-size:.75rem;">${time}</span>
        </div>`;
    }).join('') + `</div>`;
}

window.copyText = function (text) {
  navigator.clipboard.writeText(text).then(() => toast('Copied to clipboard! 📋', 'success'));
};

/* ============================================================
   BUILD HTML
   ============================================================ */
function buildHTML() {
  const yr = new Date().getFullYear();
  document.getElementById('app').innerHTML = `

    <!-- LOGIN -->
    <div class="page" id="page-login">
      <div class="auth-page">
        <div class="auth-bg">
          <div class="auth-bg-orb auth-bg-orb-1"></div>
          <div class="auth-bg-orb auth-bg-orb-2"></div>
        </div>
        <div class="auth-card">
          <div class="auth-logo">naimedia<span class="dot">.</span></div>
          <div class="auth-subtitle">Sign in to your account</div>
          <div class="alert alert-error hidden" id="login-alert"></div>
          <form id="login-form">
            <div class="form-group"><label for="login-email">Email</label><input type="email" id="login-email" class="form-control" placeholder="your@email.com" required autocomplete="email"></div>
            <div class="form-group"><label for="login-password">Password</label><input type="password" id="login-password" class="form-control" placeholder="••••••••" required autocomplete="current-password"></div>
            <button type="submit" class="btn btn-primary" style="width:100%;margin-top:.5rem;">Sign In</button>
          </form>

          <div style="display:flex; align-items:center; margin: 1.5rem 0;">
            <div style="flex:1; height:1px; background:var(--border-subtle);"></div>
            <div style="margin:0 1rem; font-size:0.85rem; color:var(--text-muted);">or continue with</div>
            <div style="flex:1; height:1px; background:var(--border-subtle);"></div>
          </div>
          <button type="button" class="btn btn-secondary" style="width:100%; display:flex; justify-content:center; align-items:center; gap:0.5rem; border:1px solid var(--border-subtle); background:transparent;" onclick="signInWithGoogle()">
            <svg width="18" height="18" viewBox="0 0 24 24"><path fill="#EA4335" d="M5.266 9.765A7.077 7.077 0 0112 4.909c1.69 0 3.218.6 4.418 1.582L19.91 3C17.782 1.145 15.055 0 12 0 7.27 0 3.198 2.698 1.24 6.65l4.026 3.115z"/><path fill="#34A853" d="M16.04 18.013c-1.09.703-2.474 1.078-4.04 1.078a7.077 7.077 0 01-6.723-4.823l-4.04 3.067A11.965 11.965 0 0012 24c2.933 0 5.735-1.043 7.834-3l-3.793-2.987z"/><path fill="#4A90E2" d="M19.834 21c2.195-2.048 3.62-5.096 3.62-9 0-.71-.109-1.473-.272-2.182H12v4.637h6.436c-.317 1.559-1.17 2.766-2.395 3.558L19.834 21z"/><path fill="#FBBC05" d="M5.277 14.268A7.12 7.12 0 014.909 12c0-.782.125-1.533.357-2.235L1.24 6.65A11.934 11.934 0 000 12c0 1.92.445 3.73 1.237 5.335l4.04-3.067z"/></svg>
            Google
          </button>
          <div class="auth-switch">Don't have an account? <a id="go-register" href="#">Get started free</a></div>
          <div class="auth-switch" style="margin-top:0.5rem;"><a id="go-forgot-password" href="#">Forgot Password?</a></div>
        </div>
      </div>
    </div>

    <!-- REGISTER — no role selector, client by default -->
    <div class="page" id="page-register">
      <div class="auth-page">
        <div class="auth-bg">
          <div class="auth-bg-orb auth-bg-orb-1"></div>
          <div class="auth-bg-orb auth-bg-orb-2"></div>
        </div>
        <div class="auth-card">
          <div class="auth-logo">naimedia<span class="dot">.</span></div>
          <div class="auth-subtitle">Create your free account</div>
          <div class="alert alert-error hidden" id="register-alert"></div>
          <form id="register-form">
            <div class="form-group"><label for="reg-name">Full Name</label><input type="text" id="reg-name" class="form-control" placeholder="John Doe" required autocomplete="name"></div>
            <div class="form-group">
              <label for="reg-phone">Phone Number</label>
              <div style="display:flex; gap:0.5rem;">
                <select id="reg-country-code" class="form-control" style="width:110px; padding-right:1rem;">
                  <option value="+961" selected>🇱🇧 +961</option>
                  <option value="+1">🇺🇸 +1</option>
                  <option value="+44">🇬🇧 +44</option>
                  <option value="+61">🇦🇺 +61</option>
                  <option value="+91">🇮🇳 +91</option>
                  <option value="+49">🇩🇪 +49</option>
                  <option value="+33">🇫🇷 +33</option>
                  <option value="+81">🇯🇵 +81</option>
                  <option value="+86">🇨🇳 +86</option>
                  <option value="+55">🇧🇷 +55</option>
                  <option value="+7">🇷🇺 +7</option>
                  <option value="+39">🇮🇹 +39</option>
                  <option value="+34">🇪🇸 +34</option>
                  <option value="+82">🇰🇷 +82</option>
                  <option value="+31">🇳🇱 +31</option>
                  <option value="+41">🇨🇭 +41</option>
                  <option value="+46">🇸🇪 +46</option>
                  <option value="+52">🇲🇽 +52</option>
                  <option value="+971">🇦🇪 +971</option>
                  <option value="+966">🇸🇦 +966</option>
                  <option value="+27">🇿🇦 +27</option>
                  <option value="+20">🇪🇬 +20</option>
                  <option value="+212">🇲🇦 +212</option>
                  <option value="+213">🇩🇿 +213</option>
                  <option value="+216">🇹🇳 +216</option>
                </select>
                <input type="tel" id="reg-phone" class="form-control" placeholder="123 456 7890" required autocomplete="tel" style="flex:1;">
              </div>
            </div>
            <div class="form-group"><label for="reg-email">Email</label><input type="email" id="reg-email" class="form-control" placeholder="your@email.com" required autocomplete="email"></div>
            <div class="form-group"><label for="reg-password">Password</label><input type="password" id="reg-password" class="form-control" placeholder="Min. 6 characters" required autocomplete="new-password"></div>
            <button type="submit" class="btn btn-primary" style="width:100%;margin-top:.5rem;">Create Account</button>
          </form>

          <div style="display:flex; align-items:center; margin: 1.5rem 0;">
            <div style="flex:1; height:1px; background:var(--border-subtle);"></div>
            <div style="margin:0 1rem; font-size:0.85rem; color:var(--text-muted);">or continue with</div>
            <div style="flex:1; height:1px; background:var(--border-subtle);"></div>
          </div>
          <button type="button" class="btn btn-secondary" style="width:100%; display:flex; justify-content:center; align-items:center; gap:0.5rem; border:1px solid var(--border-subtle); background:transparent;" onclick="signInWithGoogle()">
            <svg width="18" height="18" viewBox="0 0 24 24"><path fill="#EA4335" d="M5.266 9.765A7.077 7.077 0 0112 4.909c1.69 0 3.218.6 4.418 1.582L19.91 3C17.782 1.145 15.055 0 12 0 7.27 0 3.198 2.698 1.24 6.65l4.026 3.115z"/><path fill="#34A853" d="M16.04 18.013c-1.09.703-2.474 1.078-4.04 1.078a7.077 7.077 0 01-6.723-4.823l-4.04 3.067A11.965 11.965 0 0012 24c2.933 0 5.735-1.043 7.834-3l-3.793-2.987z"/><path fill="#4A90E2" d="M19.834 21c2.195-2.048 3.62-5.096 3.62-9 0-.71-.109-1.473-.272-2.182H12v4.637h6.436c-.317 1.559-1.17 2.766-2.395 3.558L19.834 21z"/><path fill="#FBBC05" d="M5.277 14.268A7.12 7.12 0 014.909 12c0-.782.125-1.533.357-2.235L1.24 6.65A11.934 11.934 0 000 12c0 1.92.445 3.73 1.237 5.335l4.04-3.067z"/></svg>
            Google
          </button>
          <div class="auth-switch">Already have an account? <a id="go-login" href="#">Sign in</a></div>
        </div>
      </div>
    </div>

    <!-- FORGOT PASSWORD -->
    <div class="page" id="page-forgot-password">
      <div class="auth-page">
        <div class="auth-bg">
          <div class="auth-bg-orb auth-bg-orb-1"></div>
        </div>
        <div class="auth-card">
          <div class="auth-logo">naimedia<span class="dot">.</span></div>
          <div class="auth-subtitle" id="forgot-subtitle">Reset your password</div>
          <div class="alert alert-error hidden" id="forgot-alert"></div>
          
          <form id="forgot-request-form">
            <div class="form-group"><label for="forgot-email">Email</label><input type="email" id="forgot-email" class="form-control" placeholder="your@email.com" required autocomplete="email"></div>
            <button type="submit" class="btn btn-primary" style="width:100%;margin-top:.5rem;">Send 6-Digit Code</button>
          </form>

          <form id="forgot-verify-form" class="hidden">
            <div class="form-group"><label for="forgot-otp">Verification Code</label><input type="text" id="forgot-otp" class="form-control" placeholder="Code from email" required autocomplete="one-time-code" maxlength="8" style="letter-spacing:4px; font-weight:bold; text-align:center; font-size:1.2rem;"></div>
            <div class="form-group"><label for="forgot-new-password">New Password</label><input type="password" id="forgot-new-password" class="form-control" placeholder="Min. 6 characters" required autocomplete="new-password"></div>
            <button type="submit" class="btn btn-primary" style="width:100%;margin-top:.5rem;">Update Password</button>
          </form>

          <div class="auth-switch"><a id="forgot-go-login" href="#">Back to Login</a></div>
        </div>
      </div>
    </div>

    <!-- STORE -->
    <div class="page active" id="page-store">
      <div class="store-page">
        <div id="store-nav"></div>

        <!-- FEATURES TICKER -->
        <div class="features-strip">
          <div class="features-scroll">
            <span class="feature-item"><span class="feature-icon">⚡</span> Instant Delivery</span>
            <span class="feature-item"><span class="feature-icon">🔐</span> Secure Payments</span>
            <span class="feature-item"><span class="feature-icon">💰</span> Auto Balance Top-Up</span>
            <span class="feature-item"><span class="feature-icon">🎯</span> Best Prices</span>
            <span class="feature-item"><span class="feature-icon">🌍</span> Available Worldwide</span>
            <span class="feature-item"><span class="feature-icon">💎</span> Premium Quality</span>
            <span class="feature-item"><span class="feature-icon">🤝</span> Reseller Deals</span>
            <span class="feature-item"><span class="feature-icon">⭐</span> Top Rated</span>
            <span class="feature-item"><span class="feature-icon">⚡</span> Instant Delivery</span>
            <span class="feature-item"><span class="feature-icon">🔐</span> Secure Payments</span>
            <span class="feature-item"><span class="feature-icon">💰</span> Auto Balance Top-Up</span>
            <span class="feature-item"><span class="feature-icon">🎯</span> Best Prices</span>
            <span class="feature-item"><span class="feature-icon">🌍</span> Available Worldwide</span>
            <span class="feature-item"><span class="feature-icon">💎</span> Premium Quality</span>
            <span class="feature-item"><span class="feature-icon">🤝</span> Reseller Deals</span>
            <span class="feature-item"><span class="feature-icon">⭐</span> Top Rated</span>
          </div>
        </div>

        <!-- PRODUCTS -->
        <section class="products-section" id="products-section">
          <!-- Search & Filter Bar -->
          <div style="display:flex;gap:.75rem;margin-bottom:2rem;flex-wrap:wrap;align-items:center;">
            <div style="flex:1;min-width:200px;position:relative;">
              <svg style="position:absolute;left:.85rem;top:50%;transform:translateY(-50%);opacity:.4;" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              <input type="text" id="store-search" class="form-control" placeholder="Search products…" oninput="filterStore()" style="padding-left:2.4rem;">
            </div>
            <select id="store-category-filter" class="form-control" onchange="filterStore()" style="width:auto;min-width:160px;padding:.65rem 1rem;">
              <option value="all">All Categories</option>
            </select>
          </div>
          <div class="product-grid" id="product-grid-store">
            <div style="grid-column:1/-1;display:flex;justify-content:center;padding:4rem;"><div class="spinner"></div></div>
          </div>
        </section>

        <footer class="footer">
          <div class="footer-inner">
            <div class="footer-logo">naimedia<span class="dot">.</span></div>
            <div class="footer-tagline">Premium digital services — auto-delivered, always.</div>
            <div class="footer-links">
              <a href="#">Terms</a>
              <a href="#">Privacy</a>
              <a href="#">Contact</a>
            </div>
            <div class="footer-copy">© ${yr} Naimedia. All rights reserved.</div>
          </div>
        </footer>
      </div>
    </div>

    <!-- TOP-UP / ADD BALANCE PAGE -->
    <div class="page" id="page-topup">
      <div class="store-page">
        <div id="topup-nav"></div>
        <section style="min-height:100vh;padding:7rem 1.5rem 4rem;max-width:620px;margin:auto;">
          <div style="margin-bottom:2.5rem;">
            <div style="display:flex;align-items:center;gap:.6rem;flex-wrap:wrap;margin-bottom:1.25rem;">
              <div style="display:inline-flex;align-items:center;gap:.4rem;background:rgba(16,217,160,.12);border:1px solid rgba(16,217,160,.4);border-radius:50px;padding:.35rem 1rem;font-size:.78rem;font-weight:700;color:var(--accent);letter-spacing:.06em;">⚡ AUTOMATIC ADD</div>
              <div style="display:inline-flex;align-items:center;gap:.4rem;background:rgba(138,78,255,.12);border:1px solid rgba(138,78,255,.35);border-radius:50px;padding:.35rem 1rem;font-size:.78rem;font-weight:700;color:#a855f7;letter-spacing:.06em;">💳 ADD BALANCE</div>
            </div>
            <h1 style="font-size:2.2rem;font-weight:800;letter-spacing:-.03em;margin-bottom:.6rem;">Top Up Your Account</h1>
            <p style="color:var(--text-muted);font-size:.97rem;line-height:1.7;">Transfer the amount to the Whish number below, add your mail in the note and balance will be automatically added.</p>
          </div>

          <!-- WHISH CARD -->
          <div style="background:linear-gradient(135deg,#1a1030 0%,#2a0d3a 100%);border:1px solid rgba(229,62,140,.3);border-radius:20px;padding:2rem;margin-bottom:1.75rem;position:relative;overflow:hidden;">
            <!-- decorative glow -->
            <div style="position:absolute;top:-40px;right:-40px;width:160px;height:160px;background:radial-gradient(circle,rgba(229,62,140,.35) 0%,transparent 70%);pointer-events:none;"></div>
            <div style="position:absolute;bottom:-30px;left:-30px;width:120px;height:120px;background:radial-gradient(circle,rgba(138,78,255,.2) 0%,transparent 70%);pointer-events:none;"></div>

            <!-- Header -->
            <div style="display:flex;align-items:center;gap:1rem;margin-bottom:1.75rem;">
              <!-- Whish logo: pink 'W' badge -->
              <div style="width:54px;height:54px;border-radius:14px;background:linear-gradient(135deg,#e53e8c,#c21c6a);display:flex;align-items:center;justify-content:center;font-size:1.6rem;font-weight:900;color:white;box-shadow:0 4px 18px rgba(229,62,140,.5);flex-shrink:0;font-family:sans-serif;letter-spacing:-2px;">W</div>
              <div>
                <div style="font-size:1.25rem;font-weight:800;color:white;">Whish Money</div>
                <div style="font-size:.8rem;color:rgba(255,255,255,.55);margin-top:.15rem;">Digital Wallet · Lebanon</div>
              </div>
              <div style="margin-left:auto;background:rgba(229,62,140,.15);border:1px solid rgba(229,62,140,.4);border-radius:50px;padding:.3rem .8rem;font-size:.72rem;font-weight:700;color:#e53e8c;">ACTIVE</div>
            </div>

            <!-- Transfer to -->
            <div style="margin-bottom:1.25rem;">
              <div style="font-size:.7rem;font-weight:700;color:rgba(255,255,255,.4);text-transform:uppercase;letter-spacing:.1em;margin-bottom:.5rem;">Transfer To (Phone Number)</div>
              <div style="display:flex;align-items:center;gap:.75rem;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.1);border-radius:12px;padding:1rem 1.15rem;">
                <div style="font-size:1.3rem;">📱</div>
                <div style="font-size:1.25rem;font-weight:800;color:white;letter-spacing:.04em;flex:1;">+961 81 561 587</div>
                <button onclick="copyTopupField('+96181561587')" style="background:rgba(229,62,140,.2);border:1px solid rgba(229,62,140,.5);border-radius:8px;padding:.4rem .75rem;color:#e53e8c;font-size:.78rem;font-weight:700;cursor:pointer;transition:all .2s;" onmouseover="this.style.background='rgba(229,62,140,.35)'" onmouseout="this.style.background='rgba(229,62,140,.2)'">Copy</button>
              </div>
            </div>

            <!-- Note / Reference -->
            <div>
              <div style="font-size:.7rem;font-weight:700;color:rgba(255,255,255,.4);text-transform:uppercase;letter-spacing:.1em;margin-bottom:.5rem;">Note / Reference (Required ⚠️)</div>
              <div style="display:flex;align-items:center;gap:.75rem;background:rgba(255,255,255,.06);border:1px solid rgba(229,62,140,.25);border-radius:12px;padding:1rem 1.15rem;">
                <div style="font-size:1.3rem;">✉️</div>
                <div style="flex:1;">
                  <div style="font-size:.72rem;color:rgba(255,255,255,.45);margin-bottom:.2rem;">Your account email</div>
                  <div style="font-size:1.05rem;font-weight:700;color:#e53e8c;word-break:break-all;" id="topup-note-email">loading…</div>
                </div>
                <button onclick="copyTopupField(document.getElementById('topup-note-email').textContent)" style="background:rgba(229,62,140,.2);border:1px solid rgba(229,62,140,.5);border-radius:8px;padding:.4rem .75rem;color:#e53e8c;font-size:.78rem;font-weight:700;cursor:pointer;transition:all .2s;" onmouseover="this.style.background='rgba(229,62,140,.35)'" onmouseout="this.style.background='rgba(229,62,140,.2)'">Copy</button>
              </div>
            </div>
          </div>

          <div style="margin-top:2rem;text-align:center;">
            <a href="#" onclick="event.preventDefault();navigate('store');renderStore()" style="color:var(--text-muted);font-size:.88rem;">← Back to Store</a>
          </div>
        </section>
      </div>
    </div>

    <!-- ORDER HISTORY PAGE -->
    <div class="page" id="page-orders">
      <div class="store-page">
        <div id="orders-nav"></div>
        <section style="min-height:100vh;padding:7rem 1.5rem 4rem;max-width:900px;margin:auto;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:2rem;flex-wrap:wrap;gap:1rem;">
            <div>
              <div class="admin-page-title" style="font-size:1.75rem;">📋 My Orders</div>
              <div class="admin-page-desc">All your past purchases and delivered credentials.</div>
            </div>
            <a href="#" onclick="event.preventDefault();navigate('store');renderStore()" style="color:var(--text-muted);font-size:.88rem;">← Back to Store</a>
          </div>
          <div class="data-table-wrap">
            <div class="table-responsive"><table><thead><tr><th>Product</th><th>Info Submitted</th><th>Credentials</th><th>Amount</th><th>Date</th></tr></thead>
            <tbody id="order-history-tbody"><tr><td colspan="5" style="text-align:center;padding:2rem;"><div class="spinner" style="margin:auto;"></div></td></tr></tbody></table></div>
          </div>
        </section>
      </div>
    </div>

    <!-- ADMIN -->
    <div class="page" id="page-admin">
      <div style="min-height:100vh;">
        <div id="admin-nav"></div>
        <div class="admin-layout">
          <aside class="admin-sidebar">
            <div class="admin-sidebar-title">Dashboard</div>
            <button id="tab-overview"  class="admin-nav-item active" onclick="switchAdminTab('overview')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>Overview</button>
            <button id="tab-products"  class="admin-nav-item" onclick="switchAdminTab('products')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg>Products</button>
            <button id="tab-users"     class="admin-nav-item" onclick="switchAdminTab('users')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>Users</button>
            <button id="tab-orders"    class="admin-nav-item" onclick="switchAdminTab('orders')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>Orders</button>
            <button id="tab-netflix"   class="admin-nav-item" onclick="switchAdminTab('netflix')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4l4 16 4-12 4 12 4-16"/></svg>Netflix Bot</button>
            <button id="tab-settings"  class="admin-nav-item" onclick="switchAdminTab('settings')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>Settings</button>
          </aside>
          <main class="admin-main">

            <div id="panel-overview" class="admin-panel active">
              <div class="admin-page-title">Dashboard</div>
              <div class="admin-page-desc">Welcome back, Admin.</div>
              <div class="stats-grid">
                <div class="stat-card"><div class="stat-label">Total Users</div><div class="stat-value primary" id="stat-users">—</div></div>
                <div class="stat-card"><div class="stat-label">Resellers</div><div class="stat-value accent" id="stat-resellers">—</div></div>
                <div class="stat-card"><div class="stat-label">Clients</div><div class="stat-value" id="stat-clients">—</div></div>
                <div class="stat-card"><div class="stat-label">Products</div><div class="stat-value warning" id="stat-products">—</div></div>
              </div>
              <div style="background:var(--surface);border:1px solid var(--border-subtle);border-radius:var(--radius-lg);padding:2rem;">
                <h3 style="margin-bottom:1rem;">Quick Actions</h3>
                <div style="display:flex;gap:1rem;flex-wrap:wrap;">
                  <button class="btn btn-primary" onclick="switchAdminTab('products');openAddProduct()">+ Add Product</button>
                  <button class="btn btn-secondary" onclick="switchAdminTab('orders')">View Orders</button>
                  <button class="btn btn-secondary" onclick="switchAdminTab('users')">Manage Users</button>
                  <button class="btn btn-accent" onclick="navigate('store');renderStore()">View Store</button>
                </div>
              </div>
            </div>

            <div id="panel-products" class="admin-panel">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:2rem;flex-wrap:wrap;gap:1rem;">
                <div><div class="admin-page-title">Products</div><div class="admin-page-desc">Manage catalog, stock, and dual pricing.</div></div>
                <button class="btn btn-primary" onclick="openAddProduct()">+ Add Product</button>
              </div>
              <div class="data-table-wrap">
                <div class="table-responsive"><table><thead><tr><th></th><th>Name</th><th>Description</th><th>Client $</th><th>Reseller $</th><th>Stock</th><th>Status</th><th>Actions</th></tr></thead>
                <tbody id="products-tbody"><tr><td colspan="8" style="text-align:center;padding:2rem;"><div class="spinner" style="margin:auto;"></div></td></tr></tbody></table></div>
              </div>
            </div>

            <div id="panel-users" class="admin-panel">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:2rem;flex-wrap:wrap;gap:1rem;">
                <div><div class="admin-page-title">Users</div><div class="admin-page-desc">Assign roles and set balances. Only you can change roles.</div></div>
                <div class="table-search"><input type="text" id="user-search" placeholder="Search users…" oninput="renderAdminUsers(this.value)"></div>
              </div>
              <div class="data-table-wrap">
                <div class="table-responsive"><table><thead><tr><th>Name</th><th>User ID</th><th>Role</th><th>Balance</th><th>Joined</th><th>Notes</th><th>Actions</th></tr></thead>
                <tbody id="users-tbody"><tr><td colspan="7" style="text-align:center;padding:2rem;"><div class="spinner" style="margin:auto;"></div></td></tr></tbody></table></div>
              </div>
            </div>

            <div id="panel-orders" class="admin-panel">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:2rem;flex-wrap:wrap;gap:1rem;">
                <div><div class="admin-page-title" id="admin-orders-title">Orders</div><div class="admin-page-desc">All customer orders with submitted info.</div></div>
                <button class="btn btn-secondary" onclick="renderAdminOrders()">↻ Refresh</button>
              </div>
              <div class="data-table-wrap">
                <div class="table-responsive"><table><thead><tr><th>ID</th><th>Product</th><th>Customer</th><th>Info</th><th>Credentials</th><th>Status</th><th>Date</th></tr></thead>
                <tbody id="orders-tbody"><tr><td colspan="7" style="text-align:center;padding:2rem;"><div class="spinner" style="margin:auto;"></div></td></tr></tbody></table></div>
              </div>
            </div>

            <div id="panel-netflix" class="admin-panel">
              <div class="admin-page-title">🎬 Netflix Bot</div>
              <div class="admin-page-desc">Automated Netflix profile creation & PIN locking. Paste the account cookies and enter a profile name.</div>

              <div style="display:grid;grid-template-columns:1fr 1fr;gap:1.5rem;margin-top:1.5rem;">
                <!-- Left: Input Form -->
                <div style="background:var(--surface);border:1px solid var(--border-subtle);border-radius:var(--radius-lg);padding:2rem;">
                  <h3 style="margin-bottom:1.25rem;display:flex;align-items:center;gap:.5rem;"><span style="font-size:1.4rem;">🍪</span> Account Setup</h3>
                  <form id="netflix-bot-form" onsubmit="event.preventDefault();runNetflixBot()">
                    <div class="form-group" style="margin-bottom:1rem;">
                      <label style="font-size:.85rem;margin-bottom:.4rem;display:block;">Profile Name *</label>
                      <input type="text" id="nf-profile-name" class="form-control" placeholder="e.g. NaimediaUser" required style="font-size:.9rem;">
                    </div>
                    <div class="form-group" style="margin-bottom:1rem;">
                      <label style="font-size:.85rem;margin-bottom:.4rem;display:block;">Account Password *</label>
                      <input type="password" id="nf-password" class="form-control" placeholder="Netflix account password" required style="font-size:.9rem;">
                      <small style="color:var(--text-dim);font-size:.72rem;">Used for security verification when locking the profile.</small>
                    </div>
                    <div class="form-group" style="margin-bottom:1.25rem;">
                      <label style="font-size:.85rem;margin-bottom:.4rem;display:block;">Account Cookies (JSON) *</label>
                      <textarea id="nf-cookies" class="form-control" rows="8" placeholder='Paste the exported cookies JSON here...' required style="font-family:monospace;font-size:.78rem;resize:vertical;"></textarea>
                    </div>
                    <button type="submit" id="nf-run-btn" class="btn btn-primary" style="width:100%;padding:.8rem;font-size:.95rem;background:linear-gradient(135deg,#e50914,#b0060f);border:none;">🚀 Create Profile & Set PIN</button>
                  </form>
                </div>

                <!-- Right: Results -->
                <div style="background:var(--surface);border:1px solid var(--border-subtle);border-radius:var(--radius-lg);padding:2rem;">
                  <h3 style="margin-bottom:1.25rem;display:flex;align-items:center;gap:.5rem;"><span style="font-size:1.4rem;">📋</span> Result</h3>
                  <div id="nf-result" style="color:var(--text-muted);font-size:.9rem;">
                    <div style="text-align:center;padding:3rem 1rem;opacity:.5;">
                      <div style="font-size:3rem;margin-bottom:.75rem;">🎬</div>
                      <p>Run the bot to see results here</p>
                    </div>
                  </div>
                </div>
              </div>

              <!-- Run History -->
              <div style="background:var(--surface);border:1px solid var(--border-subtle);border-radius:var(--radius-lg);padding:2rem;margin-top:1.5rem;">
                <h3 style="margin-bottom:1rem;">📜 Recent Runs</h3>
                <div id="nf-history" style="color:var(--text-muted);font-size:.85rem;">No runs yet.</div>
              </div>
            </div>

            <div id="panel-settings" class="admin-panel">
              <div class="admin-page-title">Settings</div>
              <div class="admin-page-desc">Configure WhatsApp contact button and Telegram notifications.</div>

              <!-- WhatsApp FAB Settings -->
              <div style="background:var(--surface);border:1px solid var(--border-subtle);border-radius:var(--radius-lg);padding:2rem;max-width:560px;margin-bottom:1.5rem;">
                <div style="display:flex;align-items:center;gap:.75rem;margin-bottom:.5rem;">
                  <div style="width:40px;height:40px;border-radius:12px;background:linear-gradient(135deg,#25d366,#128c7e);display:flex;align-items:center;justify-content:center;font-size:1.3rem;flex-shrink:0;">💬</div>
                  <h3 style="margin:0;">WhatsApp Contact Button</h3>
                </div>
                <p style="color:var(--text-muted);font-size:.87rem;margin-bottom:1.25rem;line-height:1.6;">Set your WhatsApp number to display a floating contact button on the storefront. Leave blank or clear to hide the button. Include country code (e.g. <code style="color:var(--primary-light);">96181561587</code>).</p>
                <form id="whatsapp-settings-form">
                  <div class="form-group">
                    <label for="wa-number">WhatsApp Number (with country code, no +)</label>
                    <input type="text" id="wa-number" class="form-control" placeholder="e.g. 96181561587">
                  </div>
                  <div style="display:flex;gap:1rem;flex-wrap:wrap;">
                    <button type="submit" class="btn btn-primary">💾 Save Number</button>
                    <button type="button" id="wa-clear-btn" class="btn btn-secondary">🗑 Remove Button</button>
                  </div>
                </form>
              </div>

              <!-- Telegram Settings -->
              <div style="background:var(--surface);border:1px solid var(--border-subtle);border-radius:var(--radius-lg);padding:2rem;max-width:560px;">
                <h3 style="margin-bottom:.5rem;">📱 Telegram Bot</h3>
                <div style="background:var(--surface-2);border:1px solid var(--border-subtle);border-radius:var(--radius);padding:1rem;margin-bottom:1.5rem;font-size:.85rem;color:var(--text-muted);line-height:1.9;">
                  <strong style="color:var(--text);">Setup:</strong><br>
                  1. Open Telegram → <code style="color:var(--primary-light);">@BotFather</code> → <code style="color:var(--primary-light);">/newbot</code> → copy Bot Token<br>
                  2. Start a chat with your bot → send any message<br>
                  3. Visit <code style="color:var(--primary-light);">https://api.telegram.org/bot&lt;TOKEN&gt;/getUpdates</code> → copy <code style="color:var(--primary-light);">chat.id</code>
                </div>
                <form id="telegram-settings-form">
                  <div class="form-group"><label for="tg-token">Bot Token</label><input type="text" id="tg-token" class="form-control" placeholder="123456:ABC-DEF…"></div>
                  <div class="form-group"><label for="tg-chat-id">Chat ID</label><input type="text" id="tg-chat-id" class="form-control" placeholder="e.g. 123456789"></div>
                  <div style="display:flex;gap:1rem;flex-wrap:wrap;">
                    <button type="submit" class="btn btn-primary">Save Settings</button>
                    <button type="button" id="tg-test-btn" class="btn btn-secondary">📱 Send Test Message</button>
                  </div>
                </form>
              </div>
            </div>

          </main>
        </div>
      </div>
    </div>

    <!-- PRODUCT MODAL -->
    <div class="modal-overlay" id="product-modal">
      <div class="modal" style="max-width:600px;">
        <button class="btn-icon modal-close" onclick="closeProductModal()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
        <div class="modal-title" id="product-modal-title">Add Product</div>
        <div class="modal-subtitle">Fill in the product details below.</div>
        <form id="product-form">
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:1rem;">
            <div class="form-group" style="grid-column:span 2;"><label>Product Name *</label><input type="text" id="prod-name" class="form-control" placeholder="e.g. Netflix Premium" required></div>
            <div class="form-group"><label>Category</label><input type="text" id="prod-category" class="form-control" placeholder="e.g. Streaming"></div>
            <div class="form-group"><label>Emoji Icon</label><input type="text" id="prod-emoji" class="form-control" placeholder="e.g. 🎬" maxlength="4"></div>
            <div class="form-group" style="grid-column:span 2;">
              <label>Product Image <span style="color:var(--text-dim);font-weight:400;text-transform:none;">(Upload a file or paste a URL)</span></label>
              <div style="display:flex; gap:0.5rem; margin-bottom: 0.5rem;">
                <input type="file" id="prod-image-file" accept="image/*" class="form-control" style="flex:1;">
                <input type="url" id="prod-image-url" class="form-control" placeholder="https://example.com/image.jpg" style="flex:1;">
              </div>
              <img id="prod-image-preview" src="" alt="Preview" style="display:none;margin-top:.6rem;max-height:120px;width:100%;object-fit:cover;border-radius:10px;border:1px solid var(--border-subtle);">
            </div>
            <div class="form-group" style="grid-column:span 2;"><label>Description *</label><textarea id="prod-desc" class="form-control" rows="2" required style="resize:vertical;"></textarea></div>
            <div class="form-group" style="display:none;"><label>Client Price ($)</label><input type="number" id="prod-price" class="form-control" placeholder="0.00" min="0" step="0.01" value="0"></div>
            <div class="form-group" style="display:none;"><label>Reseller Price ($)</label><input type="number" id="prod-reseller-price" class="form-control" placeholder="0.00" min="0" step="0.01" value="0"></div>

            <!-- Duration pricing -->
            <div class="form-group" style="grid-column:span 2; background: var(--surface-2); padding: 1rem; border-radius: var(--radius); border: 1px solid var(--border-subtle);">
              <label style="margin-bottom:1rem;display:block;font-size:1.1rem;font-weight:700;">Duration Prices <span style="color:var(--text-dim);font-weight:400;text-transform:none;font-size:0.85rem;">(optional)</span></label>
              
              <div style="display:grid;grid-template-columns:1fr 1fr 1fr 1fr;gap:.6rem;margin-bottom:1rem;">
                <div>
                  <div style="font-size:.75rem;color:var(--text-muted);margin-bottom:.3rem;font-weight:600;">1 Month (Client)</div>
                  <input type="number" id="prod-price-1m" class="form-control" placeholder="$" min="0" step="0.01" style="padding:.65rem .85rem;margin-bottom:.3rem;">
                  <select id="prod-stock-1m" class="form-control" style="font-size:.7rem;padding:.3rem .5rem;"><option value="shared">Shared Stock</option><option value="individual">Individual Stock</option><option value="none">No Stock</option></select>
                </div>
                <div>
                  <div style="font-size:.75rem;color:var(--text-muted);margin-bottom:.3rem;font-weight:600;">3 Months (Client)</div>
                  <input type="number" id="prod-price-3m" class="form-control" placeholder="$" min="0" step="0.01" style="padding:.65rem .85rem;margin-bottom:.3rem;">
                  <select id="prod-stock-3m" class="form-control" style="font-size:.7rem;padding:.3rem .5rem;"><option value="shared">Shared Stock</option><option value="individual">Individual Stock</option><option value="none">No Stock</option></select>
                </div>
                <div>
                  <div style="font-size:.75rem;color:var(--text-muted);margin-bottom:.3rem;font-weight:600;">6 Months (Client)</div>
                  <input type="number" id="prod-price-6m" class="form-control" placeholder="$" min="0" step="0.01" style="padding:.65rem .85rem;margin-bottom:.3rem;">
                  <select id="prod-stock-6m" class="form-control" style="font-size:.7rem;padding:.3rem .5rem;"><option value="shared">Shared Stock</option><option value="individual">Individual Stock</option><option value="none">No Stock</option></select>
                </div>
                <div>
                  <div style="font-size:.75rem;color:var(--accent);margin-bottom:.3rem;font-weight:600;">1 Year (Client)</div>
                  <input type="number" id="prod-price-1y" class="form-control" placeholder="$" min="0" step="0.01" style="padding:.65rem .85rem;border-color:rgba(16,217,160,.3);margin-bottom:.3rem;">
                  <select id="prod-stock-1y" class="form-control" style="font-size:.7rem;padding:.3rem .5rem;border-color:rgba(16,217,160,.3);"><option value="shared">Shared Stock</option><option value="individual">Individual Stock</option><option value="none">No Stock</option></select>
                </div>
              </div>

              <div style="display:grid;grid-template-columns:1fr 1fr 1fr 1fr;gap:.6rem;">
                <div>
                  <div style="font-size:.75rem;color:var(--text-muted);margin-bottom:.3rem;font-weight:600;">1 Month (Reseller)</div>
                  <input type="number" id="prod-reseller-price-1m" class="form-control" placeholder="$" min="0" step="0.01" style="padding:.65rem .85rem;">
                </div>
                <div>
                  <div style="font-size:.75rem;color:var(--text-muted);margin-bottom:.3rem;font-weight:600;">3 Months (Reseller)</div>
                  <input type="number" id="prod-reseller-price-3m" class="form-control" placeholder="$" min="0" step="0.01" style="padding:.65rem .85rem;">
                </div>
                <div>
                  <div style="font-size:.75rem;color:var(--text-muted);margin-bottom:.3rem;font-weight:600;">6 Months (Reseller)</div>
                  <input type="number" id="prod-reseller-price-6m" class="form-control" placeholder="$" min="0" step="0.01" style="padding:.65rem .85rem;">
                </div>
                <div>
                  <div style="font-size:.75rem;color:var(--accent);margin-bottom:.3rem;font-weight:600;">1 Year (Reseller)</div>
                  <input type="number" id="prod-reseller-price-1y" class="form-control" placeholder="$" min="0" step="0.01" style="padding:.65rem .85rem;border-color:rgba(16,217,160,.3);">
                </div>
              </div>
            </div>

            <div class="form-group" style="grid-column:span 2;">
              <label style="display:flex;align-items:center;gap:.75rem;cursor:pointer;margin-bottom:.5rem;">
                <input type="checkbox" id="prod-requires-input" style="width:17px;height:17px;accent-color:var(--primary);">
                Require User Input (e.g. Player ID, Username)
              </label>
              <label style="display:flex;align-items:center;gap:.75rem;cursor:pointer;">
                <input type="checkbox" id="prod-has-stock" style="width:17px;height:17px;accent-color:var(--primary);">
                Track Stock (auto-deliver accounts from inventory)
              </label>
            </div>
            <div id="stock-fields-row" style="display:none;grid-column:span 2;grid-template-columns:1fr 1fr;gap:1rem;">
              <div class="form-group"><label>Input Field Label</label><input type="text" id="prod-input-label" class="form-control" placeholder="e.g. Profile Name"></div>
              <div class="form-group"><label>Input Placeholder</label><input type="text" id="prod-input-placeholder" class="form-control" placeholder="e.g. Enter your profile name"></div>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" onclick="closeProductModal()">Cancel</button>
            <button type="submit" class="btn btn-primary">Save Product</button>
          </div>
        </form>
      </div>
    </div>

    <!-- STOCK MANAGER MODAL -->
    <div class="modal-overlay" id="stock-modal-overlay">
      <div class="modal" style="max-width:640px;">
        <button class="btn-icon modal-close" onclick="closeStockModal()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
        <div class="modal-title">Stock Manager</div>
        <div class="modal-subtitle" style="display:flex;justify-content:space-between;align-items:center;">
          <span>Product: <strong id="stock-modal-product-name">—</strong> &nbsp;|&nbsp; <span id="stock-count-info" style="color:var(--accent);"></span></span>
          <select id="stock-pool-selector" class="form-control" style="width:auto;padding:.3rem .5rem;font-size:.85rem;background:var(--surface-2);border-color:var(--border-subtle);" onchange="renderStockItems()">
            <option value="shared">Shared Pool</option>
            <option value="1m">1 Month Pool</option>
            <option value="3m">3 Months Pool</option>
            <option value="6m">6 Months Pool</option>
            <option value="1y">1 Year Pool</option>
          </select>
        </div>
        <div class="data-table-wrap" style="margin-bottom:1.5rem;max-height:220px;overflow-y:auto;">
          <div class="table-responsive"><table><thead><tr><th>Content</th><th>Status</th><th>Used At</th><th>Action</th></tr></thead>
          <tbody id="stock-items-tbody"><tr><td colspan="4" style="text-align:center;padding:1.5rem;"><div class="spinner" style="margin:auto;"></div></td></tr></tbody></table></div>
        </div>
        <form id="stock-add-form">
          <div class="form-group">
            <label>Add Stock — one item per line</label>
            <textarea id="stock-new-content" class="form-control" rows="5" placeholder="account1@email.com:password123&#10;account2@email.com:password456&#10;PROMO-CODE-XYZ" style="resize:vertical;font-family:monospace;font-size:.88rem;" required></textarea>
            <small style="color:var(--text-muted);">Each line = one stock item (account credentials, codes, etc.)</small>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" onclick="closeStockModal()">Close</button>
            <button type="submit" class="btn btn-primary">Add Stock</button>
          </div>
        </form>
      </div>
    </div>

    <!-- ORDER MODAL (customer) -->
    <div class="modal-overlay" id="order-modal-overlay">
      <div class="modal" id="order-modal" style="max-width:440px;text-align:center;">
        <button class="btn-icon modal-close" onclick="closeOrderModal()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
        <div style="font-size:3rem;margin-bottom:.75rem;" id="order-modal-emoji">📦</div>
        <div class="modal-title" id="order-modal-product-name">Product</div>
        <div style="display:flex;justify-content:center;align-items:center;gap:1.5rem;margin-bottom:1.5rem;flex-wrap:wrap;">
          <div style="text-align:left;">
            <div style="font-size:.72rem;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:.08em;">Price</div>
            <div style="font-size:1.4rem;font-weight:800;color:var(--primary-light);" id="order-modal-price">$0</div>
          </div>
          <div style="text-align:left;">
            <div style="font-size:.72rem;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:.08em;">Your Balance</div>
            <div style="font-size:1.4rem;font-weight:800;color:var(--accent);" id="order-modal-balance">$0</div>
          </div>
        </div>
        <div class="alert alert-error hidden" id="order-submit-error"></div>
        <form id="order-form" style="text-align:left;">
          <div class="form-group" id="order-phone-group" style="display:none; margin-bottom:1rem; padding:1rem; background:var(--bg-card); border-radius:8px; border:1px solid var(--border-subtle);">
            <label for="order-phone" style="color:var(--text); font-weight:600; font-size:0.9rem;">Complete your profile</label>
            <div style="font-size:0.8rem; color:var(--text-muted); margin-bottom:0.75rem;">We need a phone number to process your first order.</div>
            <div style="display:flex; gap:0.5rem;">
              <select id="order-country-code" class="form-control" style="width:105px; padding-right:0.5rem;">
                <option value="+961" selected>🇱🇧 +961</option>
                <option value="+1">🇺🇸 +1</option>
                <option value="+44">🇬🇧 +44</option>
                <option value="+61">🇦🇺 +61</option>
                <option value="+91">🇮🇳 +91</option>
                <option value="+49">🇩🇪 +49</option>
                <option value="+33">🇫🇷 +33</option>
                <option value="+81">🇯🇵 +81</option>
                <option value="+86">🇨🇳 +86</option>
                <option value="+55">🇧🇷 +55</option>
                <option value="+7">🇷🇺 +7</option>
                <option value="+39">🇮🇹 +39</option>
                <option value="+34">🇪🇸 +34</option>
                <option value="+82">🇰🇷 +82</option>
                <option value="+31">🇳🇱 +31</option>
                <option value="+41">🇨🇭 +41</option>
                <option value="+46">🇸🇪 +46</option>
                <option value="+52">🇲🇽 +52</option>
                <option value="+971">🇦🇪 +971</option>
                <option value="+966">🇸🇦 +966</option>
                <option value="+27">🇿🇦 +27</option>
                <option value="+20">🇪🇬 +20</option>
                <option value="+212">🇲🇦 +212</option>
                <option value="+213">🇩🇿 +213</option>
                <option value="+216">🇹🇳 +216</option>
              </select>
              <input type="tel" id="order-phone" class="form-control" placeholder="123 456 7890" autocomplete="tel" style="flex:1;">
            </div>
          </div>
          <div class="form-group">
            <label id="order-input-label">Your Info</label>
            <input type="text" id="order-input-field" class="form-control" placeholder="Enter details" required autocomplete="off">
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" onclick="closeOrderModal()">Cancel</button>
            <button type="submit" class="btn btn-primary">Confirm Order</button>
          </div>
        </form>
      </div>
    </div>

    <!-- SUCCESS MODAL — shows account/stock content on screen -->
    <div class="modal-overlay" id="success-modal-overlay">
      <div class="modal" style="max-width:480px;text-align:center;">
        <div style="font-size:3.5rem;margin-bottom:.5rem;" id="success-emoji">🎉</div>
        <div class="modal-title" style="color:var(--accent);">Order Confirmed!</div>
        <div style="color:var(--text-muted);font-size:.9rem;margin-bottom:.5rem;" id="success-product-name"></div>
        <div style="color:var(--text-dim);font-size:.8rem;margin-bottom:1.75rem;">Order #<span id="success-order-id"></span></div>

        <div style="background:var(--surface-2);border:1px solid var(--border);border-radius:var(--radius);padding:1.25rem;margin-bottom:1.25rem;text-align:left;">
          <div style="font-size:.72rem;font-weight:700;color:var(--accent);text-transform:uppercase;letter-spacing:.1em;margin-bottom:.75rem;">🔑 Your Account Details</div>
          <pre id="success-content-box" style="font-family:monospace;font-size:.95rem;color:var(--text);white-space:pre-wrap;word-break:break-all;background:var(--bg);border-radius:8px;padding:1rem;border:1px solid var(--border-subtle);"></pre>
          <button class="btn btn-secondary btn-sm" style="margin-top:.75rem;width:100%;" onclick="copyStockContent()">📋 Copy to Clipboard</button>
        </div>

        <div style="background:rgba(16,217,160,.08);border:1px solid var(--accent);border-radius:var(--radius);padding:.875rem;margin-bottom:1.5rem;display:flex;justify-content:space-between;align-items:center;">
          <span style="color:var(--text-muted);font-size:.88rem;">New Balance</span>
          <span style="color:var(--accent);font-weight:800;font-size:1.1rem;" id="success-new-balance">$0</span>
        </div>

        <button class="btn btn-primary" style="width:100%;" onclick="closeSuccessModal()">Done ✓</button>
      </div>
    </div>

    <!-- CART -->
    <div class="cart-sidebar" id="cart-sidebar">
      <div class="cart-head"><h3>Your Cart</h3><button class="btn-icon" onclick="closeCart()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button></div>
      <div class="cart-body" id="cart-body"></div>
      <div class="cart-foot">
        <div class="cart-total-row"><span class="cart-total-label">Total</span><span class="cart-total-amount" id="cart-total-amount">$0</span></div>
        <button class="btn btn-primary" style="width:100%;" onclick="toast('Checkout coming soon! 🚀','info')">Checkout</button>
      </div>
    </div>
    <div class="cart-overlay" id="cart-overlay" onclick="closeCart()"></div>

    <!-- MOBILE BOTTOM NAV -->
    <nav id="mobile-bottom-nav" class="mobile-bottom-nav">
      <button class="mob-nav-item active" data-page="store" onclick="navigate('store');renderStore()">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>
        <span>Store</span>
      </button>
      <button class="mob-nav-item" data-page="topup" onclick="navigate('topup');renderTopup()">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>
        <span>Balance</span>
      </button>
      <button class="mob-nav-item" data-page="orders" onclick="navigate('orders');renderOrderHistory()">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
        <span>Orders</span>
      </button>
    </nav>

    <!-- WHATSAPP FLOATING BUTTON -->
    <a id="whatsapp-fab" href="#" target="_blank" rel="noopener noreferrer" aria-label="Chat on WhatsApp" style="display:none;">
      <span class="whatsapp-fab-tooltip">Chat with us</span>
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
      </svg>
    </a>

    <!-- LOADING -->
    <div id="app-loading" style="position:fixed;inset:0;background:#0a0a0a;display:flex;flex-direction:column;align-items:center;justify-content:center;z-index:9999;gap:1.25rem;transition:opacity .4s;">
      <div style="font-family:'Inter',sans-serif;font-size:2rem;font-weight:800;letter-spacing:-.03em;color:#f0f0f0;">naimedia<span style="color:#3b82f6;">.</span></div>
      <div class="spinner"></div>
      <div style="font-size:.72rem;color:#888;text-transform:uppercase;letter-spacing:.1em;">Loading</div>
    </div>
  `;
}

/* ============================================================
   CINEMATIC AMBIENT (replaces particles — handled via CSS orbs)
   ============================================================ */
function spawnParticles() {
  // Particles replaced by CSS animated orbs in new design
}

/* ============================================================
   NAVBAR SCROLL EFFECT
   ============================================================ */
function initNavbarScroll() {
  const handle = () => {
    document.querySelectorAll('.navbar').forEach(nb => {
      nb.classList.toggle('scrolled', window.scrollY > 20);
    });
  };
  window.addEventListener('scroll', handle, { passive: true });
}

/* ============================================================
   INIT
   ============================================================ */
async function init() {
  buildHTML();
  initLogin(); initRegister(); initForgotPassword(); initProductForm(); initStockForm(); initOrderForm(); initSettingsForm();
  updateWhatsappFab(); // Apply WhatsApp FAB state from localStorage
  renderNavbar('topup-nav');
  initNavbarScroll();

  products = await fetchProducts();
  renderStore(); renderCart();

  // Spawn hero particles after DOM is ready
  setTimeout(() => {
    spawnParticles();
    initScrollReveal();
  }, 100);

  const loadingEl = document.getElementById('app-loading');

  supabase.auth.onAuthStateChange(async (event, session) => {
    if (event === 'INITIAL_SESSION') return;
    
    if (session) {
      if (document.getElementById('page-forgot-password').classList.contains('active')) return;
      
      const user = await loadUserProfile(session.user);
      if (user) {
        toast('Welcome, ' + user.profile.name + '! 👋', 'success');
        refreshAllNavbars();
        await handleUrlRoute();
      }
    } else {
      currentUser = null;
      refreshAllNavbars();
      await handleUrlRoute();
    }
    
    if (loadingEl && loadingEl.parentNode) { loadingEl.style.opacity = '0'; setTimeout(() => loadingEl.remove(), 300); }
  });

  const { data: { session } } = await supabase.auth.getSession();
  if (session) {
    if (!document.getElementById('page-forgot-password').classList.contains('active')) {
      const user = await loadUserProfile(session.user);
      if (user) {
        refreshAllNavbars();
      }
    }
  }

  await handleUrlRoute();

  if (loadingEl && loadingEl.parentNode) { loadingEl.style.opacity = '0'; setTimeout(() => loadingEl.remove(), 300); }
}

init().catch(err => {
  console.error('Init error:', err);
  document.getElementById('app-loading')?.remove();
});

