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
          tags: e.tags || [],
        })),
      });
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

server.listen(PORT, () => {
  store.ensureDirs();
  console.log(`\n  UNI Marks Learning System`);
  console.log(`  Dashboard:  http://localhost:${PORT}`);
  console.log(`  Data dir:   ${store.DATA}`);
  console.log(`\n  Press Ctrl+C to stop.\n`);
});
