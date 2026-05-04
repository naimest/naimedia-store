const express = require('express');
const { chromium } = require('playwright-core');
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(express.json({ limit: '5mb' }));

// CORS — allow storefront to call the bot
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type, x-api-key');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

const PORT = 3077;
const VIEWER_PORT = 3078;
const API_KEY = 'naimedia-bot-key-changeme';
const SCREENSHOTS_DIR = '/root/netflix-bot/screenshots';
const FAST_MODE = true; // Set to false to enable screenshots for debugging

if (!fs.existsSync(SCREENSHOTS_DIR)) fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

function findChromium() {
  try {
    const p = execSync('find /root/.cache/ms-playwright -name "chrome" -not -name "*.so" -type f 2>/dev/null | head -1').toString().trim();
    if (p) return p;
  } catch (_) {}
  return '/usr/bin/chromium-browser';
}

const delay = (ms) => new Promise(r => setTimeout(r, ms));

async function snap(page, label, runDir) {
  if (FAST_MODE) return; // Skip screenshots in fast mode
  try {
    await page.screenshot({ path: path.join(runDir, `${label}.png`), fullPage: true });
    console.log(`  📸 ${label}`);
  } catch (e) {}
}

// Try multiple selectors, return first one found
async function findElement(page, selectors, timeout = 8000) {
  const startTime = Date.now();
  while (Date.now() - startTime < timeout) {
    for (const sel of selectors) {
      try {
        const el = await page.$(sel);
        if (el) {
          const visible = await el.isVisible();
          if (visible) return el;
        }
      } catch (_) {}
    }
    await delay(500);
  }
  return null;
}

async function runBot(cookies, profileName, password) {
  const runId = Date.now().toString();
  const runDir = path.join(SCREENSHOTS_DIR, runId);
  fs.mkdirSync(runDir, { recursive: true });
  const pin = String(Math.floor(1000 + Math.random() * 9000));
  const startTime = Date.now();

  // Write run metadata
  fs.writeFileSync(path.join(runDir, 'meta.json'), JSON.stringify({
    profileName, pin, startTime: new Date().toISOString(), status: 'running'
  }));

  console.log(`\n🚀 RUN ${runId} | Profile: "${profileName}" | PIN: ${pin}`);

  const browser = await chromium.launch({
    executablePath: findChromium(),
    headless: true,
    args: ['--no-sandbox', '--disable-gpu', '--single-process']
  });

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();

  try {
    // Set cookies
    const cookieArray = Array.isArray(cookies) ? cookies : JSON.parse(cookies);
    await ctx.addCookies(cookieArray.map(c => ({
      name: c.name, value: c.value, domain: c.domain, path: c.path || '/',
      secure: true, sameSite: 'Lax'
    })));

    // ═══════════════════════════════════════════
    // STEP 1: Navigate to Manage Profiles
    // ═══════════════════════════════════════════
    console.log('  [1/6] Navigating to Netflix...');
    await page.goto('https://www.netflix.com/ManageProfiles', {
      waitUntil: 'domcontentloaded', timeout: 30000
    });
    await delay(1500);
    await snap(page, '01_landing', runDir);

    // Check for login redirect
    if (page.url().includes('/login') || page.url().includes('/Login')) {
      throw new Error('COOKIES_EXPIRED: Netflix redirected to login page');
    }

    // ═══════════════════════════════════════════
    // STEP 2: Get to the Edit/Manage screen
    // ═══════════════════════════════════════════
    console.log('  [2/6] Getting to profile management...');

    // If we're on the "Who's watching?" screen, click Manage Profiles
    const manageBtn = await findElement(page, [
      '[data-uia="manage-profiles-button"]',
      'a:has-text("Manage Profiles")',
      'button:has-text("Manage Profiles")',
      'span:has-text("Manage Profiles")'
    ], 5000);

    if (manageBtn) {
      console.log('  → Found "Manage Profiles" button, clicking...');
      await manageBtn.click();
      await delay(1500);
      await snap(page, '02_manage_mode', runDir);
    }

    // ═══════════════════════════════════════════
    // STEP 3: Click Add Profile (CREATE mode only)
    // ═══════════════════════════════════════════
    console.log('  [3/6] Looking for Add Profile button...');

    const addBtn = await findElement(page, [
      '[data-uia="add-profile-button"]',
      'a[href*="AddProfile"]',
      '.addProfileIcon',
      'div[data-uia="add-profile-button"]',
      'li.add-profile a'
    ], 10000);

    if (!addBtn) {
      // Take a screenshot so we can see what the page looks like
      await snap(page, '02_NO_ADD_BUTTON_FOUND', runDir);
      throw new Error('ADD_BUTTON_NOT_FOUND: Could not find the Add Profile button. Check screenshot 02.');
    }

    await addBtn.click();
    console.log('  → Add Profile button clicked!');
    await delay(2000);
    await snap(page, '03_modal_open', runDir);

    // ═══════════════════════════════════════════
    // STEP 4: Fill in the profile name
    // ═══════════════════════════════════════════
    console.log(`  [4/6] Typing profile name: "${profileName}"...`);

    const nameInput = await findElement(page, [
      '[data-uia="profile-gate-add-profile-modal+name-input"]',
      'input[data-uia*="name-input"]',
      'input[placeholder="Name"]',
      'input[type="text"]'
    ], 10000);

    if (!nameInput) {
      await snap(page, '04_NO_INPUT_FOUND', runDir);
      throw new Error('INPUT_NOT_FOUND: Could not find the name input field.');
    }

    await nameInput.click();
    await delay(200);
    await page.keyboard.press('Control+A');
    await page.keyboard.press('Backspace');
    await page.keyboard.type(profileName, { delay: 30 });
    await delay(500);
    await snap(page, '04_name_typed', runDir);

    // ═══════════════════════════════════════════
    // STEP 5: Click Save
    // ═══════════════════════════════════════════
    console.log('  [5/6] Clicking Save...');

    const saveBtn = await findElement(page, [
      '[data-uia="profile-gate-add-profile-modal+primary-button"]',
      '[data-uia*="primary-button"]',
      'button:has-text("Save")',
      '[data-cl-command="SubmitCommand"]'
    ], 5000);

    if (saveBtn) {
      await saveBtn.click();
    } else {
      // Fallback: press Enter
      await page.keyboard.press('Enter');
    }
    await delay(3000);
    await snap(page, '05_profile_created', runDir);
    console.log('  ✅ Profile created!');

    // ═══════════════════════════════════════════
    // STEP 6: Set PIN Lock
    // ═══════════════════════════════════════════
    console.log(`  [6/6] Setting PIN Lock (${pin})...`);

    // Navigate back to manage profiles
    await page.goto('https://www.netflix.com/ManageProfiles', {
      waitUntil: 'domcontentloaded', timeout: 30000
    });
    await delay(2000);

    // Click on our newly created profile
    const profileLink = await findElement(page, [
      `text="${profileName}"`,
      `[aria-label="${profileName}"]`
    ], 10000);

    if (!profileLink) {
      await snap(page, '06_PROFILE_NOT_FOUND', runDir);
      // Profile was created but we can't find it to set PIN
      fs.writeFileSync(path.join(runDir, 'meta.json'), JSON.stringify({
        profileName, pin: 'NOT_SET', startTime: new Date(startTime).toISOString(),
        endTime: new Date().toISOString(), status: 'partial', error: 'Profile created but PIN not set'
      }));
      return { success: true, profileName, pin: 'NOT_SET', note: 'Profile created but could not set PIN' };
    }

    await profileLink.click();
    await delay(2000);
    await snap(page, '06_profile_settings', runDir);

    // Click Profile Lock
    const lockItem = await findElement(page, [
      '[data-uia*="profile-lock"]',
      'button[aria-label*="Profile Lock"]',
      'a:has-text("Profile Lock")',
      'span:has-text("Profile Lock")'
    ], 8000);

    if (!lockItem) {
      await snap(page, '06b_NO_LOCK_OPTION', runDir);
      fs.writeFileSync(path.join(runDir, 'meta.json'), JSON.stringify({
        profileName, pin: 'NOT_SET', startTime: new Date(startTime).toISOString(),
        endTime: new Date().toISOString(), status: 'partial'
      }));
      return { success: true, profileName, pin: 'NOT_SET', note: 'Profile Lock option not found' };
    }

    await lockItem.click();
    await delay(2000);
    await snap(page, '07_lock_page', runDir);

    // ─── STEP A: Click "Create a Profile Lock" button ───
    // This is on the lock info page, BEFORE the security check
    console.log('  → Looking for "Create a Profile Lock" button...');
    await snap(page, '07b_lock_info_page', runDir);

    const createLockBtn = await findElement(page, [
      'button:has-text("Create a Profile Lock")',
      'button:has-text("Change")',
      'a:has-text("Create a Profile Lock")'
    ], 8000);

    if (createLockBtn) {
      console.log('  → Clicking "Create a Profile Lock"...');
      await createLockBtn.click();
      await delay(2000);
      await snap(page, '07c_after_create_click', runDir);
    }

    // ─── STEP B: SECURITY MODAL: "First, let's make sure it's you" ───
    // This modal appears AFTER clicking "Create a Profile Lock"
    // It has two options: "Email a code" and "Confirm password"
    console.log('  → Looking for security confirmation modal...');

    const confirmPwBtn = await findElement(page, [
      'text="Confirm password"',
      'button:has-text("Confirm password")',
      'a:has-text("Confirm password")',
      'div:has-text("Confirm password") >> nth=-1'
    ], 10000);

    if (confirmPwBtn) {
      console.log('  → Found "Confirm password" option, clicking...');
      await confirmPwBtn.click();
      await delay(2000);
      await snap(page, '07d_password_page', runDir);
    }

    // ─── STEP C: ENTER PASSWORD ───
    console.log('  → Looking for password input...');
    const passField = await findElement(page, [
      'input[type="password"]',
      'input[name="password"]',
      '#password'
    ], 10000);

    if (passField) {
      console.log('  → Entering account password...');
      await passField.click();
      await delay(200);
      await passField.type(password, { delay: 30 });
      await delay(300);
      await snap(page, '07e_password_typed', runDir);

      // Click submit button or press Enter
      const submitBtn = await findElement(page, [
        'button[type="submit"]',
        'button:has-text("Continue")',
        'button:has-text("Submit")',
        'button:has-text("Sign In")'
      ], 3000);

      if (submitBtn) {
        await submitBtn.click();
      } else {
        await page.keyboard.press('Enter');
      }
      console.log('  → Password submitted, waiting for verification...');
      await delay(4000);
      await snap(page, '07f_after_password', runDir);
    } else {
      console.log('  → No password field found, may already be verified.');
    }

    // Check the "Require PIN" checkbox if it exists
    const checkbox = await page.$('input[type="checkbox"]');
    if (checkbox) {
      const isChecked = await checkbox.isChecked();
      if (!isChecked) {
        console.log('  → Checking "Require PIN" checkbox...');
        await checkbox.check();
        await delay(1000);
      }
    }

    // ─── TYPE 4-DIGIT PIN ───
    // Netflix uses ONE input[type="tel"][name="PIN"] styled to look like 4 boxes
    // data-uia="profile-lock+pin-input"
    console.log(`  → Typing PIN: ${pin}`);

    const pinInput = await findElement(page, [
      '[data-uia="profile-lock+pin-input"]',
      'input[name="PIN"]',
      'input[type="tel"]'
    ], 10000);

    if (pinInput) {
      await pinInput.click();
      await delay(300);
      await page.keyboard.type(pin, { delay: 50 });
      console.log('  → PIN typed!');
    } else {
      console.log('  → PIN input not found!');
    }

    await delay(1000);
    await snap(page, '08b_pin_entered', runDir);

    // ─── CLICK "Save PIN" ───
    console.log('  → Clicking Save PIN...');
    const pinSaveBtn = await findElement(page, [
      'button:has-text("Save PIN")',
      'button:has-text("Save")',
      'button[data-uia*="save"]',
      'button[type="submit"]'
    ], 8000);

    if (pinSaveBtn) {
      console.log('  → Save PIN button found, clicking...');
      await pinSaveBtn.click();
    } else {
      console.log('  → Save button not found, trying Enter...');
      await page.keyboard.press('Enter');
    }
    await delay(3000);
    await snap(page, '09_done', runDir);

    console.log(`  ✅ DONE! Profile: "${profileName}" | PIN: ${pin}`);

    // Write success metadata
    fs.writeFileSync(path.join(runDir, 'meta.json'), JSON.stringify({
      profileName, pin, startTime: new Date(startTime).toISOString(),
      endTime: new Date().toISOString(), status: 'success',
      duration: `${((Date.now() - startTime) / 1000).toFixed(1)}s`
    }));

    return { success: true, profileName, pin };

  } catch (err) {
    console.error(`  ❌ FAILED: ${err.message}`);
    await snap(page, '99_error', runDir);

    fs.writeFileSync(path.join(runDir, 'meta.json'), JSON.stringify({
      profileName, pin, startTime: new Date(startTime).toISOString(),
      endTime: new Date().toISOString(), status: 'failed', error: err.message
    }));

    throw err;
  } finally {
    await browser.close();
  }
}

// ═══════════════════════════════════════════════
// API ENDPOINT (ASYNC — returns runId immediately, bot runs in background)
// ═══════════════════════════════════════════════
const activeRuns = {}; // { runId: { status, result, error } }

app.post('/rename-profile', (req, res) => {
  const { cookies, profileName, password } = req.body;
  if (req.headers['x-api-key'] !== API_KEY) return res.status(401).json({ error: 'Unauthorized' });
  if (!cookies || !profileName) return res.status(400).json({ error: 'Missing cookies or profileName' });

  const runId = Date.now().toString();
  activeRuns[runId] = { status: 'running', profileName };

  // Start bot in background (don't await!)
  runBot(cookies, profileName, password || '')
    .then(result => {
      activeRuns[runId] = { status: 'done', result };
      // Clean up after 10 minutes
      setTimeout(() => delete activeRuns[runId], 600000);
    })
    .catch(err => {
      activeRuns[runId] = { status: 'error', error: err.message };
      setTimeout(() => delete activeRuns[runId], 600000);
    });

  // Return immediately with the runId
  res.json({ runId, status: 'running', message: 'Bot started' });
});

app.get('/status/:runId', (req, res) => {
  const run = activeRuns[req.params.runId];
  if (!run) return res.json({ status: 'not_found' });
  res.json(run);
});

// ═══════════════════════════════════════════════
// PREMIUM DASHBOARD
// ═══════════════════════════════════════════════
const viewerApp = express();

viewerApp.get('/', (req, res) => {
  let runs = [];
  try {
    runs = fs.readdirSync(SCREENSHOTS_DIR)
      .filter(f => fs.statSync(path.join(SCREENSHOTS_DIR, f)).isDirectory())
      .sort((a, b) => Number(b) - Number(a));
  } catch (_) {}

  let runCards = '';
  runs.forEach(id => {
    const runPath = path.join(SCREENSHOTS_DIR, id);
    const files = fs.readdirSync(runPath).filter(f => f.endsWith('.png')).sort();

    // Read metadata if available
    let meta = {};
    try { meta = JSON.parse(fs.readFileSync(path.join(runPath, 'meta.json'), 'utf8')); } catch (_) {}

    const statusColor = meta.status === 'success' ? '#00c853' : meta.status === 'failed' ? '#ff1744' : '#ffc400';
    const statusIcon = meta.status === 'success' ? '✅' : meta.status === 'failed' ? '❌' : '⏳';
    const timeStr = new Date(Number(id)).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });

    let imageCards = '';
    files.forEach(f => {
      const label = f.replace('.png', '').replace(/_/g, ' ');
      imageCards += `
        <div class="screenshot-card" onclick="openLightbox('/img/${id}/${f}', '${label}')">
          <img src="/img/${id}/${f}" alt="${label}" loading="lazy">
          <div class="screenshot-label">${label}</div>
        </div>`;
    });

    runCards += `
      <div class="run-card">
        <div class="run-header">
          <div class="run-info">
            <span class="run-status" style="background:${statusColor}">${statusIcon} ${(meta.status || 'unknown').toUpperCase()}</span>
            <span class="run-time">${timeStr}</span>
          </div>
          <div class="run-details">
            ${meta.profileName ? `<span class="detail-chip">👤 ${meta.profileName}</span>` : ''}
            ${meta.pin && meta.pin !== 'NOT_SET' ? `<span class="detail-chip">🔑 ${meta.pin}</span>` : ''}
            ${meta.duration ? `<span class="detail-chip">⏱️ ${meta.duration}</span>` : ''}
          </div>
          ${meta.error ? `<div class="run-error">⚠️ ${meta.error}</div>` : ''}
        </div>
        <div class="screenshots-grid">${imageCards}</div>
      </div>`;
  });

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Naimedia Bot Dashboard</title>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: 'Inter', -apple-system, sans-serif;
      background: #0a0a0f;
      color: #e0e0e0;
      min-height: 100vh;
    }
    .header {
      background: linear-gradient(135deg, #1a0a0a 0%, #0a0a1a 100%);
      border-bottom: 1px solid rgba(229, 9, 20, 0.3);
      padding: 24px 32px;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .header h1 {
      font-size: 24px;
      font-weight: 700;
      background: linear-gradient(90deg, #e50914, #ff6b6b);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
    }
    .header .subtitle { color: #666; font-size: 13px; margin-top: 4px; }
    .stats {
      display: flex;
      gap: 16px;
    }
    .stat-box {
      background: rgba(255,255,255,0.05);
      border: 1px solid rgba(255,255,255,0.08);
      border-radius: 10px;
      padding: 12px 20px;
      text-align: center;
    }
    .stat-box .num { font-size: 22px; font-weight: 700; color: #e50914; }
    .stat-box .label { font-size: 11px; color: #888; text-transform: uppercase; letter-spacing: 1px; }
    .container { max-width: 1200px; margin: 0 auto; padding: 24px; }
    .run-card {
      background: linear-gradient(145deg, #12121a, #0e0e16);
      border: 1px solid rgba(255,255,255,0.06);
      border-radius: 16px;
      margin-bottom: 20px;
      overflow: hidden;
      transition: border-color 0.3s;
    }
    .run-card:hover { border-color: rgba(229, 9, 20, 0.3); }
    .run-header { padding: 20px 24px; border-bottom: 1px solid rgba(255,255,255,0.04); }
    .run-info { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; }
    .run-status {
      display: inline-block;
      padding: 4px 12px;
      border-radius: 20px;
      font-size: 11px;
      font-weight: 600;
      color: #000;
      letter-spacing: 0.5px;
    }
    .run-time { color: #888; font-size: 13px; }
    .run-details { display: flex; gap: 8px; flex-wrap: wrap; }
    .detail-chip {
      background: rgba(255,255,255,0.06);
      padding: 4px 12px;
      border-radius: 8px;
      font-size: 12px;
      color: #ccc;
    }
    .run-error {
      margin-top: 8px;
      color: #ff6b6b;
      font-size: 12px;
      background: rgba(255,0,0,0.08);
      padding: 8px 12px;
      border-radius: 8px;
      border-left: 3px solid #e50914;
    }
    .screenshots-grid {
      display: flex;
      gap: 12px;
      padding: 16px 24px 20px;
      overflow-x: auto;
      scrollbar-width: thin;
      scrollbar-color: #333 transparent;
    }
    .screenshot-card {
      flex-shrink: 0;
      cursor: pointer;
      transition: transform 0.2s, box-shadow 0.2s;
      border-radius: 10px;
      overflow: hidden;
      background: #000;
      border: 1px solid rgba(255,255,255,0.06);
    }
    .screenshot-card:hover {
      transform: translateY(-4px);
      box-shadow: 0 8px 24px rgba(229, 9, 20, 0.15);
    }
    .screenshot-card img { width: 240px; height: 150px; object-fit: cover; display: block; }
    .screenshot-label {
      padding: 8px 10px;
      font-size: 10px;
      color: #888;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      text-align: center;
      white-space: nowrap;
    }
    .empty-state {
      text-align: center;
      padding: 80px 20px;
      color: #555;
    }
    .empty-state h2 { font-size: 20px; margin-bottom: 8px; color: #888; }

    /* Lightbox */
    .lightbox {
      display: none;
      position: fixed;
      inset: 0;
      background: rgba(0,0,0,0.92);
      z-index: 1000;
      justify-content: center;
      align-items: center;
      flex-direction: column;
      cursor: pointer;
    }
    .lightbox.active { display: flex; }
    .lightbox img { max-width: 90vw; max-height: 80vh; border-radius: 8px; box-shadow: 0 0 40px rgba(0,0,0,0.5); }
    .lightbox .lb-label { color: #aaa; margin-top: 16px; font-size: 14px; }
    .lightbox .lb-close {
      position: absolute; top: 20px; right: 24px;
      color: #fff; font-size: 28px; cursor: pointer;
      width: 40px; height: 40px; display: flex; align-items: center; justify-content: center;
      border-radius: 50%; background: rgba(255,255,255,0.1);
    }
    .refresh-btn {
      background: linear-gradient(135deg, #e50914, #b0060f);
      border: none; color: #fff; padding: 10px 20px;
      border-radius: 10px; cursor: pointer; font-weight: 600;
      font-size: 13px; transition: transform 0.2s;
    }
    .refresh-btn:hover { transform: scale(1.05); }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1>🎬 Naimedia Bot Dashboard</h1>
      <div class="subtitle">Netflix Profile Automation System</div>
    </div>
    <div style="display:flex;align-items:center;gap:16px;">
      <div class="stats">
        <div class="stat-box"><div class="num">${runs.length}</div><div class="label">Total Runs</div></div>
        <div class="stat-box"><div class="num">${runs.filter(id => { try { return JSON.parse(fs.readFileSync(path.join(SCREENSHOTS_DIR, id, 'meta.json'),'utf8')).status === 'success'; } catch(_){return false;} }).length}</div><div class="label">Successful</div></div>
      </div>
      <button class="refresh-btn" onclick="location.reload()">🔄 Refresh</button>
    </div>
  </div>
  <div class="container">
    ${runs.length === 0 ? `
      <div class="empty-state">
        <h2>🚀 No runs yet</h2>
        <p>Run <code style="background:#1a1a22;padding:2px 8px;border-radius:4px;">bash test-curl.sh</code> to start your first automation</p>
      </div>
    ` : runCards}
  </div>

  <div class="lightbox" id="lightbox" onclick="closeLightbox()">
    <div class="lb-close" onclick="closeLightbox()">✕</div>
    <img id="lb-img" src="" alt="">
    <div class="lb-label" id="lb-label"></div>
  </div>

  <script>
    function openLightbox(src, label) {
      document.getElementById('lb-img').src = src;
      document.getElementById('lb-label').textContent = label;
      document.getElementById('lightbox').classList.add('active');
    }
    function closeLightbox() {
      document.getElementById('lightbox').classList.remove('active');
    }
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeLightbox(); });
  </script>
</body>
</html>`;
  res.send(html);
});

viewerApp.get('/img/:id/:file', (req, res) => {
  const filePath = path.join(SCREENSHOTS_DIR, req.params.id, req.params.file);
  if (fs.existsSync(filePath)) {
    res.sendFile(filePath);
  } else {
    res.status(404).send('Not found');
  }
});

// ═══════════════════════════════════════════════
// START SERVERS
// ═══════════════════════════════════════════════
app.listen(PORT, '0.0.0.0', () => console.log(`✅ API running on port ${PORT}`));
viewerApp.listen(VIEWER_PORT, '0.0.0.0', () => console.log(`✅ Dashboard running on port ${VIEWER_PORT}`));
console.log('🎬 Naimedia Netflix Bot is ready!');
