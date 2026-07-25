'use strict';

// Zero-dependency local web server for the UNI Marks Learning System.
// Run with:  node server.js   (then open http://localhost:4321)
// No npm install, no database — everything is JSON files under ./data.

const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');

const store = require('./lib/store');
const { analyse, analyseExemplars, findGaps } = require('./lib/analysis');
const ingest = require('./lib/ingest');
const { buildMarkedDocx } = require('./lib/docx-write');
const { autoMark, resolveCli } = require('./lib/automark');

const PORT = process.env.PORT || 4321;
const PUBLIC = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 25 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      data += chunk;
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch (err) {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 25 * 1024 * 1024) {
        reject(new Error('File too large (25MB max).'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function serveStatic(res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.normalize(path.join(PUBLIC, rel));
  if (!filePath.startsWith(PUBLIC)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('Not found');
    }
    const ext = path.extname(filePath);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
}

async function handleApi(req, res, pathname, query) {
  try {
    // GET /api/overview — everything the dashboard needs in one call.
    if (req.method === 'GET' && pathname === '/api/overview') {
      const assignments = store.listAssignments();
      const exemplars = store.listExemplars();
      const knowledge = store.getKnowledge();
      const analysis = analyse(assignments);
      const exemplarAnalysis = analyseExemplars(exemplars);
      const gaps = findGaps(analysis, exemplarAnalysis);
      return sendJson(res, 200, {
        analysis,
        exemplarAnalysis,
        gaps,
        knowledge,
        assignments: assignments.map((a) => ({
          id: a.id,
          title: a.title,
          module: a.module,
          type: a.type,
          date: a.date,
          grade: a.grade,
          wordCount: a.wordCount,
          hasEssay: Boolean(a.essay),
          hasFeedback: Boolean(a.feedback),
          criteriaCount: (a.criteria || []).length,
          needsReview: Boolean(a.needsReview),
          awaitingMark: Boolean(a.awaitingMark),
          predictedMark: a.markResult && typeof a.markResult.mark === 'number' ? a.markResult.mark : null,
          predictedClass: a.markResult ? a.markResult.classification : null,
          tags: a.tags || [],
        })),
        exemplars: exemplars.map((e) => ({
          id: e.id,
          title: e.title,
          kind: e.kind,
          module: e.module,
          type: e.type,
          classification: e.classification,
          grade: e.grade,
          source: e.source,
          hasText: Boolean(e.text),
          needsReview: Boolean(e.needsReview),
          generated: Boolean(e.generated),
          tags: e.tags || [],
        })),
      });
    }

    // GET /api/assignments/:id/marked.docx — download the marked-up Word file.
    if (req.method === 'GET' && /^\/api\/assignments\/.+\/marked\.docx$/.test(pathname)) {
      const id = decodeURIComponent(pathname.replace(/^\/api\/assignments\//, '').replace(/\/marked\.docx$/, ''));
      const a = store.getAssignment(id);
      if (!a) return sendJson(res, 404, { error: 'Not found' });
      if (!a.markResult) return sendJson(res, 400, { error: 'This draft has not been marked yet. In your terminal, say "mark my draft".' });
      const paragraphs = String(a.essay || '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
      const docx = buildMarkedDocx({
        title: a.title || 'Marked draft',
        meta: { module: a.module, question: a.question },
        paragraphs,
        comments: (a.markResult.inlineComments || []).map((c) => ({ ref: c.ref, quote: c.quote, note: c.note, kind: c.kind })),
        markResult: a.markResult,
        format: a.markResult.format,
      });
      const fname = `${(a.id || 'draft').replace(/[^a-z0-9-]+/gi, '-')}-marked.docx`;
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="${fname}"`,
        'Content-Length': docx.length,
        'Cache-Control': 'no-store',
      });
      return res.end(docx);
    }

    // GET /api/assignments/:id — full record incl. essay + feedback.
    if (req.method === 'GET' && pathname.startsWith('/api/assignments/')) {
      const id = decodeURIComponent(pathname.split('/').pop());
      const a = store.getAssignment(id);
      if (!a) return sendJson(res, 404, { error: 'Not found' });
      return sendJson(res, 200, a);
    }

    // POST /api/assignments — create or update.
    if (req.method === 'POST' && pathname === '/api/assignments') {
      const body = await readBody(req);
      const saved = store.saveAssignment(body);
      return sendJson(res, 200, saved);
    }

    // DELETE /api/assignments/:id
    if (req.method === 'DELETE' && pathname.startsWith('/api/assignments/')) {
      const id = decodeURIComponent(pathname.split('/').pop());
      const ok = store.deleteAssignment(id);
      return sendJson(res, ok ? 200 : 404, { deleted: ok });
    }

    // GET /api/exemplars/:id — full model answer / exemplar incl. text.
    if (req.method === 'GET' && pathname.startsWith('/api/exemplars/')) {
      const id = decodeURIComponent(pathname.split('/').pop());
      const e = store.getExemplar(id);
      if (!e) return sendJson(res, 404, { error: 'Not found' });
      return sendJson(res, 200, e);
    }

    // POST /api/exemplars — add a model answer / first-class example / scheme.
    if (req.method === 'POST' && pathname === '/api/exemplars') {
      const body = await readBody(req);
      return sendJson(res, 200, store.saveExemplar(body));
    }

    // DELETE /api/exemplars/:id
    if (req.method === 'DELETE' && pathname.startsWith('/api/exemplars/')) {
      const id = decodeURIComponent(pathname.split('/').pop());
      const ok = store.deleteExemplar(id);
      return sendJson(res, ok ? 200 : 404, { deleted: ok });
    }

    // POST /api/assignments/:id/automark — invoke local Claude Code to mark it.
    if (req.method === 'POST' && /^\/api\/assignments\/.+\/automark$/.test(pathname)) {
      const id = decodeURIComponent(pathname.replace(/^\/api\/assignments\//, '').replace(/\/automark$/, ''));
      const a = store.getAssignment(id);
      if (!a) return sendJson(res, 404, { error: 'Not found' });
      try {
        const markResult = await autoMark(a);
        a.markResult = markResult;
        a.awaitingMark = false;
        store.saveAssignment(a);
        return sendJson(res, 200, { ok: true, markResult });
      } catch (err) {
        return sendJson(res, 502, { error: err.message });
      }
    }

    // POST /api/ingest — drop a .docx/.txt/.md; extract text into a draft.
    // Headers: x-filename, x-target (assignment | exemplar | auto).
    if (req.method === 'POST' && pathname === '/api/ingest') {
      const filename = req.headers['x-filename'] ? decodeURIComponent(req.headers['x-filename']) : 'dropped.txt';
      const target = req.headers['x-target'] || 'auto';
      const buffer = await readRawBody(req);
      if (!buffer.length) return sendJson(res, 400, { error: 'Empty upload.' });
      const out = ingest.ingestBuffer(filename, buffer, target);
      return sendJson(res, 200, out);
    }

    // GET /api/knowledge
    if (req.method === 'GET' && pathname === '/api/knowledge') {
      return sendJson(res, 200, store.getKnowledge());
    }

    // POST /api/knowledge — replace the brain (usually done by Claude in-session).
    if (req.method === 'POST' && pathname === '/api/knowledge') {
      const body = await readBody(req);
      return sendJson(res, 200, store.saveKnowledge(body));
    }

    // GET /api/rubrics
    if (req.method === 'GET' && pathname === '/api/rubrics') {
      return sendJson(res, 200, store.listRubrics());
    }

    return sendJson(res, 404, { error: 'Unknown endpoint' });
  } catch (err) {
    return sendJson(res, 400, { error: err.message });
  }
}

const server = http.createServer((req, res) => {
  const parsed = url.parse(req.url, true);
  const pathname = parsed.pathname;
  if (pathname.startsWith('/api/')) {
    return handleApi(req, res, pathname, parsed.query);
  }
  serveStatic(res, pathname);
});

// Watch data/inbox/ so simply dropping a file into that folder ingests it.
function startInboxWatcher() {
  ingest.ensureInbox();
  // Sweep anything already sitting there at startup.
  const initial = ingest.processInbox();
  for (const r of initial) {
    if (r.error) console.log(`  inbox: skipped ${r.file} — ${r.error}`);
    else console.log(`  inbox: ingested ${r.file} as ${r.kind} (${r.record.id})`);
  }
  const debounce = new Map();
  try {
    fs.watch(ingest.INBOX, (_event, filename) => {
      if (!filename || filename.startsWith('_') || filename.startsWith('.')) return;
      if (!/\.(docx|txt|md|markdown)$/i.test(filename)) return;
      clearTimeout(debounce.get(filename));
      // Wait a beat so the file finishes writing before we read it.
      debounce.set(filename, setTimeout(() => {
        debounce.delete(filename);
        ingest.processInbox((r) => {
          if (r.error) console.log(`  inbox: skipped ${r.file} — ${r.error}`);
          else console.log(`  inbox: ingested ${r.file} as ${r.kind} (${r.record.id}) — mark it up in the app`);
        });
      }, 700));
    });
  } catch (err) {
    console.log(`  (inbox watch unavailable: ${err.message} — use "npm run ingest" instead)`);
  }
}

server.listen(PORT, () => {
  store.ensureDirs();
  console.log(`\n  UNI Marks Learning System`);
  console.log(`  Dashboard:  http://localhost:${PORT}`);
  console.log(`  Data dir:   ${store.DATA}`);
  console.log(`  Drop files: ${ingest.INBOX}`);
  const cli = resolveCli();
  if (cli) {
    console.log(`  Auto-mark:  ✓ Claude Code found at ${cli}`);
  } else {
    console.log(`  Auto-mark:  ✗ Claude Code NOT found — "Mark now" will not work.`);
    console.log(`              Install: curl -fsSL https://claude.ai/install.sh | bash  (then run: claude)`);
    console.log(`              Or start with:  CLAUDE_CLI="$(which claude)" node server.js`);
  }
  startInboxWatcher();
  console.log(`\n  Press Ctrl+C to stop.\n`);
});
