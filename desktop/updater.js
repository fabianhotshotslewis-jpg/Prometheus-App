// Self-update for the single-file app: the .exe keeps a copy of the newest index.html from GitHub in the
// user-data folder and loads it instead of the built-in copy. The built-in copy is the fallback.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const REMOTE_URL = 'https://raw.githubusercontent.com/fabianhotshotslewis-jpg/Prometheus-App/main/index.html';
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function paths(userData, bundledDir) {
  const dir = path.join(userData, 'app-update');
  return { dir, file: path.join(dir, 'index.html'), meta: path.join(dir, 'meta.json'), bundled: path.join(bundledDir, 'index.html') };
}

// Which html file to open: the cached update, unless the .exe itself was rebuilt since (then the built-in copy wins).
function pickPage(userData, bundledDir) {
  const p = paths(userData, bundledDir);
  try {
    if (fs.existsSync(p.file) && fs.existsSync(p.meta)) {
      const meta = JSON.parse(fs.readFileSync(p.meta, 'utf8'));
      const bundledHash = sha(fs.readFileSync(p.bundled));
      if (meta.shellHash === bundledHash && sha(fs.readFileSync(p.file)) === meta.hash) return { file: p.file, hash: meta.hash, cached: true };
    }
  } catch (e) { /* fall through to the built-in copy */ }
  try { return { file: p.bundled, hash: sha(fs.readFileSync(p.bundled)), cached: false }; } catch (e) { return { file: p.bundled, hash: '', cached: false }; }
}

function looksValid(text) {
  return text.length > 500000 && text.includes('PROMETHEUS') && text.trim().toLowerCase().startsWith('<!doctype html') && text.includes('</html>');
}

// Download the newest html; resolves { updated: bool, hash } and never throws.
async function checkForUpdate(fetchFn, userData, bundledDir, currentHash) {
  try {
    const res = await fetchFn(REMOTE_URL + '?t=' + Date.now());
    if (!res.ok) return { updated: false, error: 'HTTP ' + res.status };
    const text = await res.text();
    if (!looksValid(text)) return { updated: false, error: 'downloaded file failed the sanity check' };
    const hash = sha(Buffer.from(text, 'utf8'));
    if (hash === currentHash) return { updated: false, hash };
    const p = paths(userData, bundledDir);
    fs.mkdirSync(p.dir, { recursive: true });
    const tmp = p.file + '.tmp';
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, p.file);
    fs.writeFileSync(p.meta, JSON.stringify({ hash, shellHash: sha(fs.readFileSync(p.bundled)), at: new Date().toISOString() }));
    return { updated: true, hash };
  } catch (e) { return { updated: false, error: String(e && e.message || e) }; }
}

function clearCache(userData, bundledDir) { try { fs.rmSync(paths(userData, bundledDir).dir, { recursive: true, force: true }); } catch (e) { /* ignore */ } }

module.exports = { pickPage, checkForUpdate, clearCache, REMOTE_URL };
