const { chromium } = require('playwright-core');
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

function findChromium() {
  try {
    const p = execSync('find /root/.cache/ms-playwright -name "chrome" -not -name "*.so" -type f 2>/dev/null | head -1').toString().trim();
    if (p) return p;
  } catch (_) {}
  return '/usr/bin/chromium-browser';
}

function delay(min, max) {
  const ms = Math.floor(Math.random() * (max - min + 1)) + min;
  return new Promise(r => setTimeout(r, ms));
}

function generatePin() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

async function snap(page, label, screenshotDir) {
  try {
    const filename = `${label.replace(/[^a-z0-9]/gi, '_').toLowerCase()}.png`;
    const filepath = path.join(screenshotDir, filename);
    await page.screenshot({ path: filepath, fullPage: true });
    const base64 = fs.readFileSync(filepath).toString('base64');
    console.log(`  📸 Saved screenshot: ${label}`);
    return { label, path: filepath, base64: `data:image/png;base64,${base64}` };
  } catch (e) {
    console.log(`  ⚠️ Failed to take screenshot ${label}: ${e.message}`);
    return null;
  }
}

async function manageNetflixProfile({ cookies, profileName }) {
  const chromiumPath = findChromium();
  const screenshotDir = `/root/netflix-bot/screenshots/${Date.now()}`;
  fs.mkdirSync(screenshotDir, { recursive: true });
  console.log(`\n🎬 Starting Bot Run: ${screenshotDir}`);

  const screenshots = [];
  const browser = await chromium.launch({
    executablePath: chromiumPath,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--single-process']
  });

  const ctx = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    viewport: { width: 1280, height: 800 },
    locale: 'en-US'
  });

  const page = await ctx.newPage();
  const pin = generatePin();

  try {
    // ── STEP 1: Cookies ───────────────────────────────────────────
    let cookiesArray = typeof cookies === 'string' ? JSON.parse(cookies) : cookies;
    const sameSiteMap = { strict: 'Strict', lax: 'Lax', none: 'None', no_restriction: 'None' };
    const normalized = cookiesArray.map(c => ({
      name: c.name, value: c.value, domain: c.domain,
      path: c.path || '/', secure: c.secure ?? true,
      httpOnly: c.httpOnly ?? false,
      sameSite: sameSiteMap[(c.sameSite || '').toLowerCase()] || 'Lax',
      expires: c.expirationDate ? Math.floor(c.expirationDate) : undefined
    }));
    await ctx.addCookies(normalized);

    // ── STEP 2: Landing ───────────────────────────────────────────
    console.log('  [1] Navigating to ManageProfiles...');
    await page.goto('https://www.netflix.com/ManageProfiles', { waitUntil: 'networkidle', timeout: 60000 });
    await delay(3000, 5000);
    
    const initialShot = await snap(page, '01_initial_landing', screenshotDir);
    if (initialShot) screenshots.push(initialShot);

    if (page.url().includes('/login')) {
      throw new Error('Cookies Expired: Netflix redirected to login page.');
    }

    // ── STEP 3: Click Add Profile ──────────────────────────────────
    console.log('  [2] Searching for Add Profile button...');
    const addSelectors = [
      '[data-uia="add-profile-button"]', 
      'a[href*="AddProfile"]', 
      'button:has-text("Add")',
      '.addProfileIcon',
      '[aria-label*="Add Profile"]'
    ];

    let addBtn = null;
    for (const sel of addSelectors) {
      addBtn = await page.$(sel);
      if (addBtn) { console.log(`  Found button via: ${sel}`); break; }
    }

    if (!addBtn) {
      console.log('  ⚠️ No Add button found. Dumping HTML labels...');
      const labels = await page.evaluate(() => Array.from(document.querySelectorAll('span, a, button')).map(el => el.innerText).filter(t => t.length > 2));
      console.log('  Visible text:', labels.slice(0, 10));
      throw new Error('Could not find "Add Profile" button. Check screenshot 01.');
    }

    await addBtn.click();
    await delay(3000, 5000); // Wait for modal or navigation
    
    const afterClickShot = await snap(page, '02_after_click_add', screenshotDir);
    if (afterClickShot) screenshots.push(afterClickShot);

    // ── STEP 4: Fill Name (THE CRITICAL PART) ─────────────────────
    console.log(`  [3] Attempting to set name to: "${profileName}"`);
    
    // SMART FINDER: Look for ANY visible text input that isn't hidden
    const filled = await page.evaluate((targetName) => {
      const inputs = Array.from(document.querySelectorAll('input[type="text"], input:not([type])'));
      const visible = inputs.find(i => {
        const style = window.getComputedStyle(i);
        return style.display !== 'none' && style.visibility !== 'hidden' && i.offsetWidth > 0;
      });
      if (visible) {
        visible.value = '';
        visible.value = targetName;
        visible.dispatchEvent(new Event('input', { bubbles: true }));
        visible.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      }
      return false;
    }, profileName);

    if (!filled) {
      // Fallback to selectors if JS failed
      try {
        await page.fill('input[data-uia="profile-name-input"]', profileName, { timeout: 3000 });
      } catch (e) {
        throw new Error(`CRITICAL: Name input field not found on page. URL: ${page.url()}`);
      }
    }
    
    console.log('  ✅ Name input filled.');
    const filledShot = await snap(page, '03_name_filled', screenshotDir);
    if (filledShot) screenshots.push(filledShot);

    // ── STEP 5: Save ──────────────────────────────────────────────
    console.log('  [4] Clicking Save...');
    const saveSelectors = ['[data-uia="profile-save-button"]', 'button:has-text("Save")', 'button:has-text("Continue")', '.profile-button.primary'];
    let saved = false;
    for (const sel of saveSelectors) {
      try {
        await page.click(sel, { timeout: 2000 });
        saved = true;
        break;
      } catch (e) {}
    }
    
    await delay(3000, 5000);
    const finalShot = await snap(page, '04_final_result', screenshotDir);
    if (finalShot) screenshots.push(finalShot);

    // ── STEP 6: PIN (Optional Success) ──────────────────────────
    console.log('  [5] Setting PIN (best effort)...');
    let pinSet = false;
    try {
      // Return to manage
      await page.goto('https://www.netflix.com/ManageProfiles', { waitUntil: 'networkidle' });
      // Find our new profile
      const prof = await page.waitForSelector(`text="${profileName}"`, { timeout: 5000 });
      await prof.click();
      await delay(2000);
      // Look for lock
      const lock = await page.$('[data-uia="profile-lock-switch"]');
      if (lock) {
        await lock.click();
        await delay(1000);
        await page.keyboard.type(pin);
        await page.click('button:has-text("Save")');
        pinSet = true;
        console.log(`  ✅ PIN ${pin} set.`);
      }
    } catch (e) {
      console.log(`  ℹ️ PIN step skipped or failed: ${e.message}`);
    }

    return { success: true, action: 'created', profileName, pin, pinSet, screenshots };

  } catch (err) {
    console.error(`  ❌ Bot Error: ${err.message}`);
    const errShot = await snap(page, 'error_state', screenshotDir);
    if (errShot) screenshots.push(errShot);
    throw Object.assign(err, { screenshots });
  } finally {
    await browser.close();
  }
}

module.exports = { manageNetflixProfile };
