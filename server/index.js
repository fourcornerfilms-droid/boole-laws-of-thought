import http from 'node:http';
import path from 'node:path';
import { exec } from 'node:child_process';
import { URL } from 'node:url';
import { IS_SEA, getDataDir, loadEnvFiles, readBinaryAsset } from './runtime.js';
import { getDb } from './db.js';
import { getChapter, getPassage, getResources, getStudyPlan, listChapters, listCompanionSources, searchBook, searchCompanion } from './book.js';
import { evaluateBoolean } from './boolean_engine.js';
import { askAgent } from './agent.js';

loadEnvFiles();

const PREFERRED_PORT = Number(process.env.PORT || 3010);
const BIND_HOST = process.env.HOST || (IS_SEA ? '127.0.0.1' : '0.0.0.0');
const NO_OPEN = process.argv.includes('--no-open') || process.env.NO_OPEN === '1';
const ASK_PER_MIN = Math.max(1, Number(process.env.ASK_RATE_LIMIT_PER_MIN || 10));
const ASK_PER_DAY = Math.max(1, Number(process.env.ASK_DAILY_LIMIT_PER_IP || 60));

// In-memory per-IP sliding-window rate limiter to protect server-side GEMINI_API_KEY quota
const askRateBuckets = new Map();

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function checkAskRateLimit(ip) {
  const now = Date.now();
  const minCutoff = now - 60_000;
  const dayCutoff = now - 86_400_000;
  let stamps = askRateBuckets.get(ip) || [];
  stamps = stamps.filter((t) => t > dayCutoff);
  const recentMin = stamps.filter((t) => t > minCutoff).length;

  if (recentMin >= ASK_PER_MIN) {
    return { allowed: false, retryAfter: 60, reason: `Rate limit reached (${ASK_PER_MIN} AI questions/minute). Please wait a moment.` };
  }
  if (stamps.length >= ASK_PER_DAY) {
    return { allowed: false, retryAfter: 3600, reason: `Daily limit reached (${ASK_PER_DAY} AI questions/day). Please try again tomorrow.` };
  }

  stamps.push(now);
  askRateBuckets.set(ip, stamps);
  // Prevent unbounded memory growth on long-running public servers
  if (askRateBuckets.size > 5000) {
    for (const [k, v] of askRateBuckets) {
      if (!v.some((t) => t > dayCutoff)) askRateBuckets.delete(k);
    }
  }
  return { allowed: true };
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 512 * 1024) reject(new Error('Payload too large'));
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch { reject(new Error('Invalid JSON body')); }
    });
    req.on('error', reject);
  });
}

function serveStatic(res, reqPath) {
  let rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
  rel = path.posix.normalize(rel).replace(/^(\.\.\/)+/, '');
  if (rel.startsWith('..')) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  let assetKey = `public/${rel}`;
  let data = readBinaryAsset(assetKey);
  if (!data) {
    assetKey = 'public/index.html';
    data = readBinaryAsset(assetKey);
  }
  if (!data) {
    res.writeHead(404);
    return res.end('Not Found');
  }
  const ext = path.extname(assetKey).toLowerCase();
  res.writeHead(200, {
    'content-type': MIME[ext] || 'application/octet-stream',
    'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
  });
  res.end(data);
}

const db = getDb();

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  // CORS for open API usage
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  try {
    // Health & status
    if (pathname === '/v1/health' && req.method === 'GET') {
      const chapters = listChapters(db);
      const companions = listCompanionSources(db);
      return sendJson(res, 200, {
        ok: true,
        book: 'An Investigation of the Laws of Thought (George Boole, 1854)',
        chapters: chapters.length,
        companion_sources: companions.length,
        ai_configured: Boolean(process.env.GEMINI_API_KEY),
        model: process.env.GEMINI_API_KEY ? (process.env.CHAT_MODEL || 'gemini-2.5-flash') : 'local-grounded',
      });
    }

    // Indexed companion knowledge sources
    if (pathname === '/v1/companion' && req.method === 'GET') {
      return sendJson(res, 200, { sources: listCompanionSources(db) });
    }

    // List all chapters
    if (pathname === '/v1/chapters' && req.method === 'GET') {
      return sendJson(res, 200, { chapters: listChapters(db) });
    }

    // Single chapter with all sections
    const chMatch = pathname.match(/^\/v1\/chapters\/([^/]+)$/);
    if (chMatch && req.method === 'GET') {
      const ch = getChapter(db, decodeURIComponent(chMatch[1]));
      if (!ch) return sendJson(res, 404, { error: 'Chapter not found' });
      return sendJson(res, 200, ch);
    }

    // Passage lookup by reference (?ref=Ch. III §15)
    if (pathname === '/v1/passage' && req.method === 'GET') {
      const ref = url.searchParams.get('ref');
      if (!ref) return sendJson(res, 400, { error: 'Missing ?ref parameter' });
      const p = getPassage(db, ref);
      if (!p) return sendJson(res, 404, { error: `Passage not found: ${ref}` });
      return sendJson(res, 200, p);
    }

    // Full-text search (Boole + companion knowledge sources)
    if (pathname === '/v1/search' && req.method === 'GET') {
      const q = url.searchParams.get('q') || '';
      const chapter_id = url.searchParams.get('chapter') || null;
      const limit = Math.min(40, Math.max(1, Number(url.searchParams.get('limit') || 20)));
      const any = url.searchParams.get('match') === 'any';
      const primary = searchBook(db, q, { limit, chapter_id, any });
      const companion = chapter_id ? { results: [] } : searchCompanion(db, q, { limit: Math.min(10, limit), any });
      return sendJson(res, 200, { ...primary, companion_results: companion.results });
    }

    // 22-week study plan (Preface + Note + Ch. I in Week 1, then 1 chapter/week)
    if (pathname === '/v1/plan' && req.method === 'GET') {
      return sendJson(res, 200, getStudyPlan());
    }

    // Resources (Concordance, Theorems, Timeline, External Links, Starter Prompts)
    if (pathname === '/v1/resources' && req.method === 'GET') {
      return sendJson(res, 200, getResources());
    }

    // Interactive Boolean Algebra Lab API
    if (pathname === '/v1/boolean/evaluate' && req.method === 'POST') {
      const body = await readBody(req);
      const out = evaluateBoolean(body.expression, { eliminate: body.eliminate || null });
      return sendJson(res, 200, out);
    }

    // Grounded AI Study Agent (rate-limited per IP to protect server-side GEMINI_API_KEY)
    if (pathname === '/v1/ask' && req.method === 'POST') {
      const ip = getClientIp(req);
      const limit = checkAskRateLimit(ip);
      if (!limit.allowed) {
        res.setHeader('Retry-After', String(limit.retryAfter));
        return sendJson(res, 429, { error: limit.reason });
      }
      const body = await readBody(req);
      const out = await askAgent(db, {
        question: body.question,
        history: body.history || [],
        context_ref: body.context_ref || null,
      });
      return sendJson(res, 200, out);
    }

    // Local device progress persistence (no login required, just like the Bible App)
    if (pathname === '/v1/local/progress' && req.method === 'GET') {
      const deviceId = url.searchParams.get('device_id') || 'default';
      const row = db.prepare('SELECT state_json, updated_at FROM local_progress WHERE device_id = ?').get(deviceId);
      return sendJson(res, 200, {
        device_id: deviceId,
        state: row ? JSON.parse(row.state_json) : null,
        updated_at: row?.updated_at || null,
      });
    }

    if (pathname === '/v1/local/progress' && req.method === 'PUT') {
      const body = await readBody(req);
      const deviceId = String(body.device_id || 'default').slice(0, 64);
      const stateJson = JSON.stringify(body.state || {});
      const now = Date.now();
      db.prepare('INSERT OR REPLACE INTO local_progress (device_id, state_json, updated_at) VALUES (?, ?, ?)')
        .run(deviceId, stateJson, now);
      return sendJson(res, 200, { ok: true, device_id: deviceId, updated_at: now });
    }

    // Serve static web client
    if (req.method === 'GET') {
      return serveStatic(res, pathname);
    }

    return sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    console.error('[Server error]', err);
    return sendJson(res, 400, { error: err.message || 'Bad request' });
  }
});

function openBrowser(url) {
  if (process.platform === 'win32') {
    exec(`start "" "${url}"`);
  } else if (process.platform === 'darwin') {
    exec(`open "${url}"`);
  } else {
    exec(`xdg-open "${url}"`);
  }
}

function startListening(port, retriesLeft = process.env.PORT ? 0 : 10) {
  server.once('error', (err) => {
    if (err.code === 'EADDRINUSE' && retriesLeft > 0) {
      startListening(port + 1, retriesLeft - 1);
    } else {
      console.error('Failed to start server:', err.message);
      process.exit(1);
    }
  });

  server.listen(port, BIND_HOST, () => {
    const actualPort = server.address().port;
    const url = `http://localhost:${actualPort}`;
    const mode = process.env.GEMINI_API_KEY
      ? `Gemini Agent (${process.env.CHAT_MODEL || 'gemini-2.5-flash'})`
      : 'Local Grounded Mode (add GEMINI_API_KEY in .env for live AI)';
    console.log(`\n  ====================================================`);
    console.log(`  Boole Study — The Laws of Thought (1854)`);
    console.log(`  URL:     ${url} (bound to ${BIND_HOST})`);
    console.log(`  AI Mode: ${mode}`);
    if (IS_SEA) {
      console.log(`  Data:    ${getDataDir()}`);
      console.log(`  Close this window or press Ctrl+C to exit.`);
    }
    console.log(`  ====================================================\n`);
    if (IS_SEA && !NO_OPEN) {
      openBrowser(url);
    }
  });
}

startListening(PREFERRED_PORT);
