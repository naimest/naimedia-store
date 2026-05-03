const express = require('express');
const { manageNetflixProfile } = require('./netflix');
const fs = require('fs');
const path = require('path');

require('dotenv').config();

const app = express();
app.use(express.json());

const API_KEY = process.env.API_KEY || 'naimedia-bot-key-changeme';
const PORT = process.env.PORT || 3077;
const SCREENSHOTS_DIR = '/root/netflix-bot/screenshots';

// ── Auth middleware (skip /health and /screenshots) ──────────────
app.use((req, res, next) => {
  if (req.path === '/health' || req.path.startsWith('/screenshots')) return next();
  const key = req.headers['x-api-key'];
  if (key !== API_KEY) return res.status(401).json({ success: false, error: 'Unauthorized' });
  next();
});

// ── Health check ─────────────────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

// ── Screenshot viewer (HTML gallery) ─────────────────────────────
app.get('/screenshots', (req, res) => {
  let runs = [];
  try {
    if (fs.existsSync(SCREENSHOTS_DIR)) {
      runs = fs.readdirSync(SCREENSHOTS_DIR)
        .filter(f => fs.statSync(path.join(SCREENSHOTS_DIR, f)).isDirectory())
        .sort((a, b) => Number(b) - Number(a)); // newest first
    }
  } catch (_) {}

  const runsHtml = runs.map(runId => {
    const runDir = path.join(SCREENSHOTS_DIR, runId);
    const files = fs.readdirSync(runDir).filter(f => f.endsWith('.png')).sort();
    const date = new Date(Number(runId)).toLocaleString('en-US', { timeZone: 'UTC' });

    const thumbsHtml = files.map(f =>
      `<div class="thumb" onclick="openModal('/screenshots/${runId}/${f}', '${f}')">
        <img src="/screenshots/${runId}/${f}" loading="lazy" />
        <span>${f.replace('.png','')}</span>
      </div>`
    ).join('');

    return `
      <div class="run">
        <div class="run-header">
          <span class="run-id">🎬 Run: ${runId}</span>
          <span class="run-date">${date} UTC</span>
          <span class="run-count">${files.length} screenshots</span>
        </div>
        <div class="thumbs">${thumbsHtml || '<p class="empty">No screenshots in this run</p>'}</div>
      </div>`;
  }).join('');

  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>Netflix Bot — Screenshots</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { background: #0f0f13; color: #e0e0e0; font-family: 'Segoe UI', sans-serif; min-height: 100vh; }

    header {
      background: linear-gradient(135deg, #e50914 0%, #b20710 100%);
      padding: 20px 32px;
      display: flex; align-items: center; gap: 14px;
    }
    header h1 { font-size: 1.4rem; font-weight: 700; color: #fff; }
    header .sub { font-size: 0.85rem; color: rgba(255,255,255,0.7); }
    .badge { background: rgba(0,0,0,0.3); border-radius: 20px; padding: 4px 12px; font-size: 0.75rem; color: #fff; }

    .container { max-width: 1400px; margin: 0 auto; padding: 32px 24px; }

    .empty-state { text-align: center; padding: 80px 20px; color: #555; }
    .empty-state h2 { font-size: 1.5rem; margin-bottom: 8px; }

    .run { margin-bottom: 40px; background: #1a1a22; border-radius: 12px; overflow: hidden; border: 1px solid #2a2a35; }
    .run-header {
      padding: 14px 20px; background: #22222e;
      display: flex; align-items: center; gap: 16px; flex-wrap: wrap;
      border-bottom: 1px solid #2a2a35;
    }
    .run-id { font-weight: 600; font-size: 0.9rem; color: #e50914; }
    .run-date { font-size: 0.8rem; color: #888; }
    .run-count { margin-left: auto; background: #e50914; color: #fff; border-radius: 20px; padding: 2px 10px; font-size: 0.75rem; font-weight: 600; }

    .thumbs { display: flex; flex-wrap: wrap; gap: 12px; padding: 16px; }
    .thumb {
      display: flex; flex-direction: column; align-items: center; gap: 6px;
      cursor: pointer; border-radius: 8px; overflow: hidden;
      background: #12121a; border: 2px solid transparent; transition: border-color 0.2s, transform 0.2s;
      width: 180px; flex-shrink: 0;
    }
    .thumb:hover { border-color: #e50914; transform: translateY(-2px); }
    .thumb img { width: 180px; height: 110px; object-fit: cover; display: block; }
    .thumb span { font-size: 0.65rem; color: #888; padding: 4px 6px 8px; text-align: center; word-break: break-all; }

    /* Modal */
    .modal { display: none; position: fixed; inset: 0; background: rgba(0,0,0,0.92); z-index: 1000; align-items: center; justify-content: center; flex-direction: column; gap: 12px; }
    .modal.open { display: flex; }
    .modal img { max-width: 95vw; max-height: 85vh; border-radius: 8px; box-shadow: 0 0 40px rgba(229,9,20,0.3); }
    .modal .label { color: #fff; font-size: 0.9rem; opacity: 0.7; }
    .modal .close { position: fixed; top: 20px; right: 24px; font-size: 2rem; cursor: pointer; color: #fff; opacity: 0.6; }
    .modal .close:hover { opacity: 1; }
    .modal .nav { display: flex; gap: 12px; }
    .modal .nav button {
      background: #e50914; color: #fff; border: none; border-radius: 6px;
      padding: 8px 20px; cursor: pointer; font-size: 0.9rem; font-weight: 600;
    }
    .modal .nav button:hover { background: #ff1e2d; }

    .refresh { display: flex; justify-content: flex-end; margin-bottom: 20px; }
    .refresh button {
      background: #e50914; color: #fff; border: none; border-radius: 8px;
      padding: 10px 22px; cursor: pointer; font-size: 0.9rem; font-weight: 600;
    }
    .refresh button:hover { background: #ff1e2d; }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>🎬 Netflix Bot — Screenshot Viewer</h1>
      <div class="sub">Live debug view of every automation step</div>
    </div>
    <div class="badge">${runs.length} run${runs.length !== 1 ? 's' : ''}</div>
  </header>

  <div class="container">
    <div class="refresh">
      <button onclick="location.reload()">🔄 Refresh</button>
    </div>
    ${runs.length === 0
      ? `<div class="empty-state"><h2>📭 No screenshots yet</h2><p>Run a test and screenshots will appear here.</p></div>`
      : runsHtml
    }
  </div>

  <!-- Modal -->
  <div class="modal" id="modal" onclick="closeModal()">
    <span class="close" onclick="closeModal()">✕</span>
    <img id="modal-img" src="" alt="" onclick="event.stopPropagation()"/>
    <div class="label" id="modal-label"></div>
    <div class="nav" onclick="event.stopPropagation()">
      <button onclick="changeImg(-1)">← Prev</button>
      <button onclick="changeImg(1)">Next →</button>
    </div>
  </div>

  <script>
    let allImgs = [];
    let currentIdx = 0;

    // Build flat list of all images in order
    document.querySelectorAll('.thumb').forEach((el, i) => {
      const img = el.querySelector('img');
      const label = el.querySelector('span').textContent;
      allImgs.push({ src: img.src, label });
    });

    function openModal(src, label) {
      currentIdx = allImgs.findIndex(x => x.src.endsWith(src.split('/screenshots/')[1] || src));
      if (currentIdx === -1) currentIdx = 0;
      showImg(currentIdx);
      document.getElementById('modal').classList.add('open');
    }

    function closeModal() { document.getElementById('modal').classList.remove('open'); }

    function showImg(idx) {
      const item = allImgs[idx];
      document.getElementById('modal-img').src = item.src;
      document.getElementById('modal-label').textContent = item.label;
    }

    function changeImg(dir) {
      currentIdx = (currentIdx + dir + allImgs.length) % allImgs.length;
      showImg(currentIdx);
    }

    // Keyboard navigation
    document.addEventListener('keydown', e => {
      if (e.key === 'ArrowRight') changeImg(1);
      if (e.key === 'ArrowLeft') changeImg(-1);
      if (e.key === 'Escape') closeModal();
    });
  </script>
</body>
</html>`);
});

// ── Serve individual screenshot files ────────────────────────────
app.get('/screenshots/:runId/:file', (req, res) => {
  const filePath = path.join(SCREENSHOTS_DIR, req.params.runId, req.params.file);
  if (!fs.existsSync(filePath)) return res.status(404).send('Not found');
  res.sendFile(filePath);
});

// ── Add/Rename Profile ────────────────────────────────────────────
app.post('/rename-profile', async (req, res) => {
  const { cookies, profileName, orderId } = req.body;

  if (!cookies || !profileName) {
    return res.status(400).json({ success: false, error: 'Missing fields: cookies, profileName' });
  }

  console.log(`\n[${new Date().toISOString()}] 🎬 New request`);
  console.log(`  Order:   ${orderId}`);
  console.log(`  Using Cookies Auth`);
  console.log(`  Profile: "${profileName}"`);

  try {
    const result = await manageNetflixProfile({ cookies, profileName });
    console.log(`[${new Date().toISOString()}] ✅ Success — action: ${result.action}`);
    console.log(`  📸 Total screenshots: ${result.screenshots?.length || 0}`);
    res.json({ success: true, ...result });
  } catch (err) {
    console.error(`[${new Date().toISOString()}] ❌ Error: ${err.message}`);
    res.status(500).json({
      success: false,
      error: err.message,
      screenshots: err.screenshots || []
    });
  }
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`\n🚀 Naimedia Netflix Bot running on port ${PORT}`);
  console.log(`🔑 API Key: ${API_KEY}`);
  console.log(`📸 Screenshot viewer: http://67.205.158.144:${PORT}/screenshots`);
});
