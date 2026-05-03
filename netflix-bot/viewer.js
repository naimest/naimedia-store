/**
 * Netflix Bot — Screenshot Viewer
 * Run: node viewer.js
 * Open: http://67.205.158.144:3078
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 3078;
const SCREENSHOTS_DIR = '/root/netflix-bot/screenshots';

const server = http.createServer((req, res) => {
  const url = req.url === '/' ? '/index' : req.url;

  // ── Serve a screenshot PNG file ────────────────────────────────
  if (url.startsWith('/img/')) {
    const parts = url.replace('/img/', '').split('/');
    if (parts.length === 2) {
      const filePath = path.join(SCREENSHOTS_DIR, parts[0], parts[1]);
      if (fs.existsSync(filePath)) {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        return fs.createReadStream(filePath).pipe(res);
      }
    }
    res.writeHead(404); return res.end('Not found');
  }

  // ── Serve the main HTML gallery ────────────────────────────────
  let runs = [];
  try {
    if (fs.existsSync(SCREENSHOTS_DIR)) {
      runs = fs.readdirSync(SCREENSHOTS_DIR)
        .filter(f => fs.statSync(path.join(SCREENSHOTS_DIR, f)).isDirectory())
        .sort((a, b) => Number(b) - Number(a));
    }
  } catch (_) {}

  const runsHtml = runs.map(runId => {
    const runDir = path.join(SCREENSHOTS_DIR, runId);
    let files = [];
    try { files = fs.readdirSync(runDir).filter(f => f.endsWith('.png')).sort(); } catch (_) {}
    const date = new Date(Number(runId)).toLocaleString('en-US', { timeZone: 'UTC' });

    const thumbsHtml = files.map((f, i) =>
      `<div class="thumb" onclick="openModal(${JSON.stringify('/img/' + runId + '/' + f)}, ${JSON.stringify(f.replace('.png',''))})">
        <img src="/img/${runId}/${f}" loading="lazy" />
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
        <div class="thumbs">${thumbsHtml || '<p class="empty">No screenshots in this run.</p>'}</div>
      </div>`;
  }).join('');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>Netflix Bot — Screenshots</title>
  <style>
    *{box-sizing:border-box;margin:0;padding:0}
    body{background:#0f0f13;color:#e0e0e0;font-family:'Segoe UI',sans-serif;min-height:100vh}
    header{background:linear-gradient(135deg,#e50914,#b20710);padding:20px 32px;display:flex;align-items:center;gap:14px}
    header h1{font-size:1.4rem;font-weight:700;color:#fff}
    header .sub{font-size:.85rem;color:rgba(255,255,255,.7)}
    .badge{background:rgba(0,0,0,.3);border-radius:20px;padding:4px 12px;font-size:.75rem;color:#fff}
    .container{max-width:1400px;margin:0 auto;padding:32px 24px}
    .top{display:flex;justify-content:flex-end;margin-bottom:20px}
    .btn{background:#e50914;color:#fff;border:none;border-radius:8px;padding:10px 22px;cursor:pointer;font-size:.9rem;font-weight:600}
    .btn:hover{background:#ff1e2d}
    .empty-state{text-align:center;padding:80px 20px;color:#555}
    .empty-state h2{font-size:1.5rem;margin-bottom:8px}
    .run{margin-bottom:40px;background:#1a1a22;border-radius:12px;overflow:hidden;border:1px solid #2a2a35}
    .run-header{padding:14px 20px;background:#22222e;display:flex;align-items:center;gap:16px;flex-wrap:wrap;border-bottom:1px solid #2a2a35}
    .run-id{font-weight:600;font-size:.9rem;color:#e50914}
    .run-date{font-size:.8rem;color:#888}
    .run-count{margin-left:auto;background:#e50914;color:#fff;border-radius:20px;padding:2px 10px;font-size:.75rem;font-weight:600}
    .thumbs{display:flex;flex-wrap:wrap;gap:12px;padding:16px}
    .thumb{display:flex;flex-direction:column;align-items:center;gap:6px;cursor:pointer;border-radius:8px;overflow:hidden;background:#12121a;border:2px solid transparent;transition:border-color .2s,transform .2s;width:180px;flex-shrink:0}
    .thumb:hover{border-color:#e50914;transform:translateY(-2px)}
    .thumb img{width:180px;height:110px;object-fit:cover;display:block}
    .thumb span{font-size:.65rem;color:#888;padding:4px 6px 8px;text-align:center;word-break:break-all}
    .empty{color:#555;padding:12px;font-size:.85rem}
    .modal{display:none;position:fixed;inset:0;background:rgba(0,0,0,.93);z-index:1000;align-items:center;justify-content:center;flex-direction:column;gap:12px}
    .modal.open{display:flex}
    .modal img{max-width:95vw;max-height:82vh;border-radius:8px;box-shadow:0 0 40px rgba(229,9,20,.3)}
    .modal .label{color:#fff;font-size:.9rem;opacity:.7}
    .modal .close{position:fixed;top:20px;right:24px;font-size:2rem;cursor:pointer;color:#fff;opacity:.6;line-height:1}
    .modal .close:hover{opacity:1}
    .nav{display:flex;gap:12px}
    .nav button{background:#e50914;color:#fff;border:none;border-radius:6px;padding:8px 22px;cursor:pointer;font-size:.9rem;font-weight:600}
    .nav button:hover{background:#ff1e2d}
  </style>
</head>
<body>
<header>
  <div>
    <h1>🎬 Netflix Bot — Screenshot Viewer</h1>
    <div class="sub">Debug view of every automation step</div>
  </div>
  <div class="badge">${runs.length} run${runs.length !== 1 ? 's' : ''}</div>
</header>
<div class="container">
  <div class="top"><button class="btn" onclick="location.reload()">🔄 Refresh</button></div>
  ${runs.length === 0
    ? `<div class="empty-state"><h2>📭 No screenshots yet</h2><p>Run a test and screenshots will appear here.</p></div>`
    : runsHtml}
</div>
<div class="modal" id="modal" onclick="closeModal()">
  <span class="close" onclick="closeModal()">✕</span>
  <img id="modal-img" src="" onclick="event.stopPropagation()"/>
  <div class="label" id="modal-label"></div>
  <div class="nav" onclick="event.stopPropagation()">
    <button onclick="changeImg(-1)">← Prev</button>
    <button onclick="changeImg(1)">Next →</button>
  </div>
</div>
<script>
  let imgs=[], idx=0;
  document.querySelectorAll('.thumb').forEach(el=>{
    imgs.push({src:el.querySelector('img').src, label:el.querySelector('span').textContent});
  });
  function openModal(src,label){
    idx=imgs.findIndex(x=>x.src.includes(src.split('/img/')[1]||src));
    if(idx===-1)idx=0;
    showImg(idx);
    document.getElementById('modal').classList.add('open');
  }
  function closeModal(){document.getElementById('modal').classList.remove('open')}
  function showImg(i){
    document.getElementById('modal-img').src=imgs[i].src;
    document.getElementById('modal-label').textContent=imgs[i].label;
  }
  function changeImg(d){idx=(idx+d+imgs.length)%imgs.length;showImg(idx);}
  document.addEventListener('keydown',e=>{
    if(e.key==='ArrowRight')changeImg(1);
    if(e.key==='ArrowLeft')changeImg(-1);
    if(e.key==='Escape')closeModal();
  });
</script>
</body>
</html>`;

  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end(html);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`📸 Screenshot viewer running at http://0.0.0.0:${PORT}`);
});
