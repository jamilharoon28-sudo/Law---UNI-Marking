'use strict';

// Frontend for the UNI Marks Learning System. Pure vanilla JS, no build step.

const view = document.getElementById('view');
const tabs = document.getElementById('tabs');
let STATE = null;

async function api(path, opts) {
  const res = await fetch(path, opts);
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
  return res.json();
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
  );
}

// A reusable drag-and-drop / click-to-upload zone. `target` is 'assignment' or
// 'exemplar'. On success it reloads STATE and calls onDone(record).
function dropZone(target, onDone) {
  const wrap = document.createElement('div');
  wrap.className = 'dropzone';
  wrap.innerHTML = `<div><strong>Drop a .docx, .txt or .md here</strong> — or click to choose</div>
    <div class="dz-sub">The text is extracted automatically into a draft ${target === 'exemplar' ? 'model answer' : 'assignment'} you can then complete.</div>
    <input type="file" accept=".docx,.txt,.md,.markdown" />`;
  const input = wrap.querySelector('input');
  const msg = document.createElement('div');
  msg.className = 'dz-sub';

  async function upload(file) {
    if (!file) return;
    msg.textContent = `Extracting “${file.name}”…`;
    try {
      const buf = await file.arrayBuffer();
      const out = await fetch('/api/ingest', {
        method: 'POST',
        headers: { 'x-filename': encodeURIComponent(file.name), 'x-target': target },
        body: buf,
      });
      const data = await out.json();
      if (!out.ok) throw new Error(data.error || 'Ingest failed');
      msg.textContent = `Ingested ✓ “${data.record.title}” — review and complete it below.`;
      STATE = await api('/api/overview');
      refreshFoot();
      if (onDone) onDone(data.record, data.kind);
    } catch (err) {
      msg.textContent = 'Error: ' + err.message;
    }
  }

  wrap.addEventListener('click', () => input.click());
  input.addEventListener('change', () => upload(input.files[0]));
  ['dragenter', 'dragover'].forEach((ev) =>
    wrap.addEventListener(ev, (e) => { e.preventDefault(); wrap.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach((ev) =>
    wrap.addEventListener(ev, (e) => { e.preventDefault(); wrap.classList.remove('drag'); }));
  wrap.addEventListener('drop', (e) => upload(e.dataTransfer.files[0]));

  const container = document.createElement('div');
  container.appendChild(wrap);
  container.appendChild(msg);
  return container;
}

function refreshFoot() {
  const el = document.getElementById('foot-status');
  if (el && STATE) {
    el.textContent = `${STATE.analysis.totals.assignments} assignments · brain updated ${STATE.knowledge.updated} · ${STATE.knowledge.sessionsCount} learning sessions`;
  }
}

function trendPill(t) {
  const map = { improving: 'good', declining: 'bad', steady: 'flat' };
  return `<span class="pill ${map[t] || 'flat'}">${esc(t || '—')}</span>`;
}
function classPill(c) {
  const rank = { '1st': 'good', '2:1': 'good', '2:2': 'warn', '3rd': 'bad', 'Fail': 'bad' };
  return c ? `<span class="pill ${rank[c] || 'flat'}">${esc(c)}</span>` : '';
}

// --- Tabs ---
tabs.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-tab]');
  if (!btn) return;
  [...tabs.children].forEach((b) => b.classList.toggle('active', b === btn));
  render(btn.dataset.tab);
});

async function load() {
  try {
    STATE = await api('/api/overview');
    document.getElementById('foot-status').textContent =
      `${STATE.analysis.totals.assignments} assignments · brain updated ${STATE.knowledge.updated} · ${STATE.knowledge.sessionsCount} learning sessions`;
    render('dashboard');
  } catch (err) {
    view.innerHTML = `<div class="empty">Could not load data: ${esc(err.message)}<br/>Is the server running? <code>node server.js</code></div>`;
  }
}

function render(tab) {
  if (!STATE) return;
  if (tab === 'dashboard') return renderDashboard();
  if (tab === 'coaching') return renderCoaching();
  if (tab === 'assignments') return renderAssignments();
  if (tab === 'mark') return renderMark();
  if (tab === 'library') return renderLibrary();
  if (tab === 'add') return renderAddForm();
}

// ---------- Dashboard ----------
function lineChart(timeline) {
  if (!timeline.length) return '<p class="muted">No graded work yet.</p>';
  const W = 720, H = 220, pad = 34;
  const pts = timeline;
  const xStep = pts.length > 1 ? (W - pad * 2) / (pts.length - 1) : 0;
  const ys = pts.map((p) => p.pct);
  const minY = Math.min(40, Math.min(...ys) - 5);
  const maxY = Math.max(80, Math.max(...ys) + 5);
  const scaleY = (v) => H - pad - ((v - minY) / (maxY - minY)) * (H - pad * 2);
  const scaleX = (i) => pad + i * xStep;
  const linePts = pts.map((p, i) => `${scaleX(i)},${scaleY(p.pct)}`).join(' ');
  const area = `${scaleX(0)},${H - pad} ${linePts} ${scaleX(pts.length - 1)},${H - pad}`;
  const grids = [40, 50, 60, 70]
    .filter((g) => g >= minY && g <= maxY)
    .map((g) => `<line class="grid-line" x1="${pad}" y1="${scaleY(g)}" x2="${W - pad}" y2="${scaleY(g)}"/>
       <text class="axis-label" x="4" y="${scaleY(g) + 3}">${g}</text>`)
    .join('');
  const dots = pts
    .map((p, i) => `<circle class="pt" cx="${scaleX(i)}" cy="${scaleY(p.pct)}" r="4"><title>${esc(p.title)} — ${p.pct}%</title></circle>`)
    .join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Grade trend">
    <defs><linearGradient id="grad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="var(--accent)"/><stop offset="100%" stop-color="var(--accent)" stop-opacity="0"/>
    </linearGradient></defs>
    ${grids}
    <polygon class="area" points="${area}"/>
    <polyline class="line" points="${linePts}"/>
    ${dots}
  </svg>`;
}

function barRows(items, labelKey, valKey, max = 100) {
  if (!items.length) return '<p class="muted">No data yet.</p>';
  return items
    .map((it) => {
      const val = it[valKey];
      const w = Math.max(2, Math.min(100, (val / max) * 100));
      return `<div class="bar-row"><span>${esc(it[labelKey])}</span>
        <div class="bar-track"><div class="bar-fill" style="width:${w}%"></div></div>
        <span class="bar-num">${val == null ? '—' : val + '%'}</span></div>`;
    })
    .join('');
}

function renderDashboard() {
  const a = STATE.analysis;
  const t = a.totals;
  if (t.graded === 0) {
    view.innerHTML = `<div class="empty">
      <h2>Nothing to learn from yet</h2>
      <p>Add your first marked assignment on the <strong>+ Add work</strong> tab.<br/>
      Then in your terminal, tell Claude Code: <em>"study my marks and update the brain"</em>.</p>
    </div>`;
    return;
  }
  const momentum = t.momentum;
  const momPill =
    momentum == null ? '' :
    momentum > 0 ? `<span class="pill good">▲ +${momentum} pts</span>` :
    momentum < 0 ? `<span class="pill bad">▼ ${momentum} pts</span>` :
    `<span class="pill flat">flat</span>`;

  view.innerHTML = `
    <div class="cards">
      <div class="card stat">
        <div class="label">Overall average</div>
        <div class="big">${t.overallAvg ?? '—'}%</div>
        <div class="sub">${classPill(t.overallClassification)} across ${t.graded} graded pieces</div>
      </div>
      <div class="card stat">
        <div class="label">Trajectory</div>
        <div class="big">${trendPill(t.trend)}</div>
        <div class="sub">Recent vs early: ${momPill || '—'}</div>
      </div>
      <div class="card stat">
        <div class="label">Focus area</div>
        <div class="big" style="font-size:1.2rem">${a.criteria.length ? esc(a.criteria[0].name) : '—'}</div>
        <div class="sub">${a.criteria.length ? 'Weakest criterion · ' + a.criteria[0].avgPct + '%' : 'Add rubric scores to unlock'}</div>
      </div>
      <div class="card stat">
        <div class="label">Top strength</div>
        <div class="big" style="font-size:1.2rem">${a.strongestCriteria.length ? esc(a.strongestCriteria[0].name) : '—'}</div>
        <div class="sub">${a.strongestCriteria.length ? a.strongestCriteria[0].avgPct + '% avg' : 'Add rubric scores'}</div>
      </div>
    </div>

    <div class="section-title">Grade trend over time</div>
    <div class="card full">${lineChart(a.timeline)}</div>

    <div class="cards" style="margin-top:1rem">
      <div class="card full">
        <h2>By module</h2>
        ${barRows(a.modules, 'name', 'avg')}
      </div>
    </div>

    <div class="cards" style="margin-top:1rem">
      <div class="card">
        <h2>Rubric criteria — weakest first</h2>
        ${a.criteria.length ? a.criteria.map((c) =>
          `<div class="theme-item"><span class="theme-name">${esc(c.name)}</span>
           <span class="theme-meta">${c.avgPct}% · ${trendPill(c.trend)}</span></div>`).join('') :
          '<p class="muted">No rubric criteria recorded yet.</p>'}
      </div>
      <div class="card">
        <h2>Recurring feedback themes</h2>
        ${a.themes.length ? `<ul class="theme-list">` + a.themes.slice(0, 8).map((th) => {
          const tone = th.negative > th.positive ? 'bad' : th.positive > th.negative ? 'good' : 'flat';
          return `<li class="theme-item"><span class="theme-name">${esc(th.theme)}</span>
            <span class="theme-meta"><span class="pill ${tone}">${th.count}×</span></span></li>`;
        }).join('') + `</ul>` : '<p class="muted">Add feedback text to mine themes.</p>'}
      </div>
    </div>

    ${STATE.gaps && STATE.gaps.length ? `<div class="card full" style="margin-top:1rem">
      <h2>The gap to a top answer</h2>
      <p class="muted">Themes that strong answers in your library lean on <em>and</em> your feedback keeps flagging — your highest-leverage focus.</p>
      ${STATE.gaps.map((g) => `<div class="theme-item">
        <span class="theme-name">${esc(g.theme)}</span>
        <span class="theme-meta"><span class="pill good">${g.exemplarCount}× in model answers</span>
        ${g.weakScore != null ? `<span class="pill bad">you: ${g.weakScore}% on this criterion</span>` : ''}
        ${g.flaggedInFeedback ? `<span class="pill warn">flagged ${g.flaggedInFeedback}× in feedback</span>` : ''}</span></div>`).join('')}
    </div>` : (STATE.exemplarAnalysis && STATE.exemplarAnalysis.count === 0 ? `<div class="card full" style="margin-top:1rem">
      <h2>Add model answers to unlock gap analysis</h2>
      <p class="muted">Put first-class exemplars or model answers in the <strong>Model answers</strong> tab. The system will compare what top answers do against where you lose marks, and show you the gap.</p>
    </div>` : '')}

    ${a.wordCountInsight ? `<div class="card full" style="margin-top:1rem">
      <h2>Does length help you?</h2>
      <p class="muted">Correlation between word count and grade: <strong>${a.wordCountInsight.correlation}</strong>
      (${a.wordCountInsight.correlation > 0.3 ? 'longer tends to score higher' : a.wordCountInsight.correlation < -0.3 ? 'longer tends to score LOWER — tighten up' : 'little relationship — length is not your lever'})
      · ${a.wordCountInsight.samples} samples.</p>
    </div>` : ''}
  `;
}

// ---------- Coaching (the brain) ----------
function renderCoaching() {
  const k = STATE.knowledge;
  const kpoint = (p) => `<div class="kpoint">${esc(p.point || p)}
    ${p.advice ? `<div class="k-evidence">→ ${esc(p.advice)}</div>` : ''}
    ${p.evidence && p.evidence.length ? `<div class="k-evidence">evidence: ${p.evidence.map(esc).join(', ')}</div>` : ''}
    ${p.frequency ? `<div class="k-evidence">seen ${p.frequency}× ${p.trend ? '· ' + esc(p.trend) : ''}</div>` : ''}
  </div>`;

  const anyBrain = k.strengths.length || k.weaknesses.length || k.styleGuide.length || k.goals.length;
  view.innerHTML = `
    <div class="card full">
      <h2>Profile</h2>
      <p>${esc(k.profile.summary)}</p>
      <p class="muted">Current: ${classPill(k.profile.currentClassification) || '—'}
        &nbsp;→&nbsp; Target: ${classPill(k.profile.targetClassification) || '—'}</p>
    </div>

    ${!anyBrain ? `<div class="empty" style="margin-top:1rem">
      <h2>The brain is empty</h2>
      <p>This page fills up as Claude Code studies your work. In your terminal, run a session and say:<br/>
      <em>"read all my assignments and feedback, then update data/knowledge.json with what you learn."</em></p>
    </div>` : ''}

    ${k.weaknesses.length ? `<div class="section-title">What's holding your marks back</div>
      <div class="card full">${k.weaknesses.map(kpoint).join('')}</div>` : ''}

    ${k.strengths.length ? `<div class="section-title">Your strengths — keep doing these</div>
      <div class="card full">${k.strengths.map(kpoint).join('')}</div>` : ''}

    ${k.styleGuide.length ? `<div class="section-title">Your personalised writing rules</div>
      <div class="card full"><ul class="list">${k.styleGuide.map((s) => `<li class="kpoint">${esc(s)}</li>`).join('')}</ul></div>` : ''}

    ${(k.exemplarInsights && k.exemplarInsights.length) ? `<div class="section-title">What top answers do (learned from your model answers)</div>
      <div class="card full">${k.exemplarInsights.map(kpoint).join('')}</div>` : ''}

    ${k.goals.length ? `<div class="section-title">Active goals</div>
      <div class="card full">${k.goals.map((g) => `<div class="kpoint">${esc(g.goal || g)}
        ${g.status ? `<span class="pill flat">${esc(g.status)}</span>` : ''}</div>`).join('')}</div>` : ''}

    ${k.changelog.length ? `<div class="section-title">Learning log</div>
      <div class="card full"><ul class="list">${k.changelog.slice().reverse().slice(0, 12).map((c) =>
        `<li class="theme-item"><span class="theme-meta">${esc(c.date)}</span><span>${esc(c.note)}</span></li>`).join('')}</ul></div>` : ''}
  `;
}

// ---------- Assignments ----------
function renderAssignments() {
  const items = STATE.assignments;
  if (!items.length) {
    view.innerHTML = `<div class="empty"><h2>No assignments yet</h2><p>Add one on the <strong>+ Add work</strong> tab.</p></div>`;
    return;
  }
  view.innerHTML = `<div class="card full"><table class="assign">
    <thead><tr><th>Date</th><th>Title</th><th>Module</th><th>Mark</th><th>Feedback</th><th>Rubric</th></tr></thead>
    <tbody>${items.map((a) => {
      const pct = a.grade && typeof a.grade.mark === 'number'
        ? Math.round((a.grade.mark / (a.grade.outOf || 100)) * 100) : null;
      return `<tr data-id="${esc(a.id)}">
        <td class="muted">${esc(a.date || '')}</td>
        <td>${esc(a.title)}${a.needsReview ? '<span class="pill warn review-flag">needs review</span>' : ''}</td>
        <td class="muted">${esc(a.module || '')}</td>
        <td>${pct == null ? '—' : pct + '%'} ${classPill(pct == null ? null : ukClass(pct))}</td>
        <td>${a.hasFeedback ? '✓' : '—'}</td>
        <td>${a.criteriaCount || '—'}</td>
      </tr>`;
    }).join('')}</tbody></table></div>`;
  view.querySelectorAll('tr[data-id]').forEach((tr) =>
    tr.addEventListener('click', () => showDetail(tr.dataset.id)));
}

function ukClass(pct) {
  if (pct >= 70) return '1st';
  if (pct >= 60) return '2:1';
  if (pct >= 50) return '2:2';
  if (pct >= 40) return '3rd';
  return 'Fail';
}

async function showDetail(id) {
  const a = await api('/api/assignments/' + encodeURIComponent(id));
  const pct = a.grade && typeof a.grade.mark === 'number'
    ? Math.round((a.grade.mark / (a.grade.outOf || 100)) * 100) : null;
  view.innerHTML = `<button class="back" id="back">← all assignments</button>
    <div class="detail">
      <h2>${esc(a.title)}</h2>
      <p class="muted">${esc(a.module || '')} · ${esc(a.type || '')} · ${esc(a.date || '')}
        ${pct != null ? '· ' + pct + '% ' : ''}${pct != null ? classPill(ukClass(pct)) : ''}</p>
      ${(a.criteria || []).length ? `<div class="section-title">Rubric breakdown</div>
        ${a.criteria.map((c) => `<div class="theme-item"><span>${esc(c.name)}</span>
          <span class="theme-meta">${c.score}/${c.outOf || 10}</span></div>
          ${c.comment ? `<p class="muted" style="font-size:.82rem;margin:.2rem 0 .6rem">${esc(c.comment)}</p>` : ''}`).join('')}` : ''}
      ${a.markResult ? `<div class="section-title">Claude's mark</div>${markReport(a)}` : ''}
      ${a.feedback ? `<div class="section-title">Tutor feedback</div><pre>${esc(a.feedback)}</pre>` : ''}
      ${a.essay ? `<div class="section-title">${a.type === 'draft' ? 'Draft text' : 'Submitted text'}</div><pre>${esc(a.essay)}</pre>` : ''}
      ${a.reflection ? `<div class="section-title">Your reflection</div><pre>${esc(a.reflection)}</pre>` : ''}
    </div>`;
  document.getElementById('back').addEventListener('click', () => {
    [...tabs.children].forEach((b) => b.classList.toggle('active', b.dataset.tab === 'assignments'));
    renderAssignments();
  });
}

// ---------- Library (model answers & exemplars) ----------
const KIND_LABEL = {
  'model-answer': 'Model answer',
  'first-class-exemplar': 'First-class exemplar',
  'marking-scheme': 'Marking scheme',
  'past-paper': 'Past paper',
  'guidance': 'Guidance',
  'lecture-note': 'Lecture note',
};

function renderLibrary() {
  const items = STATE.exemplars || [];
  const ex = STATE.exemplarAnalysis || { count: 0, themes: [] };

  const insights = ex.count
    ? `<div class="card full">
        <h2>What strong answers emphasise</h2>
        <p class="muted">Mined from ${ex.count} item${ex.count === 1 ? '' : 's'} in your library.</p>
        ${ex.themes.length ? ex.themes.slice(0, 8).map((t) =>
          `<div class="theme-item"><span class="theme-name">${esc(t.theme)}</span>
           <span class="theme-meta"><span class="pill good">${t.count}×</span></span></div>`).join('')
          : '<p class="muted">Add text to your exemplars to mine what they emphasise.</p>'}
      </div>`
    : '';

  const list = items.length
    ? `<div class="card full"><table class="assign">
        <thead><tr><th>Title</th><th>Kind</th><th>Module</th><th>Grade</th><th>Text</th></tr></thead>
        <tbody>${items.map((e) => `<tr data-exid="${esc(e.id)}">
          <td>${esc(e.title)}
            ${e.needsReview ? '<span class="pill warn review-flag">needs review</span>' : ''}
            ${e.generated ? '<span class="pill badge-gen review-flag">generated</span>' : ''}</td>
          <td class="muted">${esc(KIND_LABEL[e.kind] || e.kind || '')}</td>
          <td class="muted">${esc(e.module || '')}</td>
          <td>${classPill(e.classification) || (e.grade && e.grade.mark != null ? e.grade.mark + '%' : '—')}</td>
          <td>${e.hasText ? '✓' : '—'}</td>
        </tr>`).join('')}</tbody></table></div>`
    : `<div class="empty"><h2>No model answers yet</h2>
        <p>Add a first-class exemplar, a lecturer's model answer, or a marking scheme below.<br/>
        This is how the system learns what the <em>best</em> answers look like — not just how you currently write.</p></div>`;

  view.innerHTML = `
    <p class="muted" style="margin:0 0 1rem">Your target library — examples of excellent work to aim at. Claude studies these to coach you toward the top band.</p>
    <div id="ex-drop-slot"></div>
    ${insights}
    <div class="section-title">Library</div>
    ${list}
    <div style="margin-top:1.2rem"></div>
    <div id="ex-form-slot"></div>
  `;

  document.getElementById('ex-drop-slot').appendChild(
    dropZone('exemplar', () => renderLibrary()));

  view.querySelectorAll('tr[data-exid]').forEach((tr) =>
    tr.addEventListener('click', () => showExemplar(tr.dataset.exid)));

  // Mount the add-exemplar form.
  const slot = document.getElementById('ex-form-slot');
  slot.appendChild(document.getElementById('tpl-exemplar-form').content.cloneNode(true));
  const form = document.getElementById('exemplar-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const payload = {
      title: fd.get('title'),
      module: fd.get('module') || undefined,
      kind: fd.get('kind'),
      type: fd.get('type'),
      classification: fd.get('classification') || undefined,
      grade: fd.get('mark') ? { mark: parseFloat(fd.get('mark')), outOf: 100 } : undefined,
      source: fd.get('source') || undefined,
      text: fd.get('text') || undefined,
      whyItsGood: fd.get('whyItsGood') || undefined,
      tags: fd.get('tags') ? fd.get('tags').split(',').map((s) => s.trim()).filter(Boolean) : [],
    };
    const msg = document.getElementById('ex-save-msg');
    try {
      await api('/api/exemplars', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      msg.textContent = 'Saved ✓ reloading…';
      STATE = await api('/api/overview');
      renderLibrary();
    } catch (err) {
      msg.textContent = 'Error: ' + err.message;
    }
  });
}

async function showExemplar(id) {
  const e = await api('/api/exemplars/' + encodeURIComponent(id));
  view.innerHTML = `<button class="back" id="back">← library</button>
    <div class="detail">
      <h2>${esc(e.title)}</h2>
      <p class="muted">${esc(KIND_LABEL[e.kind] || e.kind || '')} · ${esc(e.module || '')}
        ${e.classification ? '· ' + classPill(e.classification) : ''}
        ${e.grade && e.grade.mark != null ? '· ' + e.grade.mark + '%' : ''}
        ${e.source ? '· source: ' + esc(e.source) : ''}</p>
      ${e.whyItsGood ? `<div class="section-title">Why it's good</div><pre>${esc(e.whyItsGood)}</pre>` : ''}
      ${e.text ? `<div class="section-title">The text</div><pre>${esc(e.text)}</pre>` : '<p class="muted">No text saved for this item.</p>'}
    </div>`;
  document.getElementById('back').addEventListener('click', () => {
    [...tabs.children].forEach((b) => b.classList.toggle('active', b.dataset.tab === 'library'));
    renderLibrary();
  });
}

// ---------- Mark my draft ----------
function inlineCommentsHtml(m) {
  if (!(m.inlineComments || []).length) return '';
  return `<div class="section-title">In-line comments (pinpointed to your text)</div>
    ${m.inlineComments.map((c, i) => `<div class="kpoint">
      <strong>${esc(c.kind || c.ref || 'Comment ' + (i + 1))}:</strong> ${esc(c.note)}
      ${c.quote ? `<div class="k-evidence">on: “${esc(c.quote)}”</div>` : ''}
    </div>`).join('')}`;
}
function downloadBtnHtml(a) {
  return `<div style="margin-top:1rem">
    <a class="dl-btn" href="/api/assignments/${encodeURIComponent(a.id)}/marked.docx">⭳ Download marked .docx (with Word comments)</a>
  </div>`;
}

function lawbridgeReport(a, m) {
  const sev = { 'Critical Revision': 'bad', 'Important Improvement': 'warn', 'Refinement': 'flat' };
  return `<div class="mark-report">
    <div class="mark-head">
      <div class="mark-score">${m.mark == null ? '—' : m.mark}<span>/${m.outOf || 25}</span></div>
      <div>
        <div class="pill good">${esc(m.markLabel || (m.markBand ? 'Mark ' + m.markBand : ''))}</div>
        <div class="muted" style="font-size:.78rem;margin-top:.3rem">marked by ${esc(m.markedBy || 'Claude')}${m.date ? ' · ' + esc(m.date) : ''}</div>
      </div>
    </div>
    ${(m.dimensions || []).length ? `<div class="section-title">Assessment against the dimensions</div>
      <table class="assign"><thead><tr><th>Dimension</th><th>Mark</th><th>Why</th><th>How to strengthen</th></tr></thead>
      <tbody>${m.dimensions.map((d) => `<tr>
        <td><strong>${esc(d.name)}</strong></td>
        <td>${d.score}/${d.outOf || 5}</td>
        <td class="muted" style="font-size:.82rem">${esc(d.why || '')}</td>
        <td class="muted" style="font-size:.82rem">${esc(d.howToStrengthen || '')}</td>
      </tr>`).join('')}</tbody></table>` : ''}
    ${m.overallDiagnosis ? `<div class="section-title">Overall diagnosis</div><p>${esc(m.overallDiagnosis)}</p>` : ''}
    ${(m.whatYouDidWell || []).length ? `<div class="section-title">What you did well</div>
      <ul class="list">${m.whatYouDidWell.map((w) => `<li class="kpoint">${esc(w)}</li>`).join('')}</ul>` : ''}
    ${(m.prioritiesToImprove || []).length ? `<div class="section-title">Priorities to improve</div>
      ${m.prioritiesToImprove.map((p) => `<div class="kpoint">
        <span class="pill ${sev[p.severity] || 'flat'}">${esc(p.severity || 'Improvement')}</span> ${esc(p.text || '')}</div>`).join('')}` : ''}
    ${m.nextAction ? `<div class="section-title">Next action</div><p>${esc(m.nextAction)}</p>` : ''}
    ${inlineCommentsHtml(m)}
    ${downloadBtnHtml(a)}
  </div>`;
}

function markReport(a) {
  const m = a.markResult;
  if (!m) return '';
  if (m.format === 'lawbridge') return lawbridgeReport(a, m);
  const pct = typeof m.mark === 'number' ? m.mark : null;
  return `<div class="mark-report">
    <div class="mark-head">
      <div class="mark-score">${pct == null ? '—' : pct}<span>/100</span></div>
      <div>
        <div>${classPill(m.classification || (pct != null ? ukClass(pct) : null))}</div>
        <div class="muted" style="font-size:.78rem;margin-top:.3rem">marked by ${esc(m.markedBy || 'Claude')}${m.date ? ' · ' + esc(m.date) : ''}</div>
      </div>
    </div>
    ${m.topFix ? `<div class="kpoint" style="border-left:3px solid var(--accent)"><strong>Highest-leverage fix:</strong> ${esc(m.topFix)}</div>` : ''}
    ${(m.criteria || []).length ? `<div class="section-title">Per-criterion</div>
      ${m.criteria.map((c) => `<div class="theme-item"><span>${esc(c.name)}</span>
        <span class="theme-meta">${c.score}/${c.outOf || 10}</span></div>
        ${c.comment ? `<p class="muted" style="font-size:.82rem;margin:.2rem 0 .5rem">${esc(c.comment)}</p>` : ''}`).join('')}` : ''}
    ${m.general ? `<div class="section-title">Feedback (in your professor's voice)</div><pre>${esc(m.general)}</pre>` : ''}
    ${(m.inlineComments || []).length ? `<div class="section-title">In-line comments (pinpointed to your text)</div>
      ${m.inlineComments.map((c, i) => `<div class="kpoint">
        <strong>${esc(c.ref || 'Comment ' + (i + 1))}:</strong> ${esc(c.note)}
        ${c.quote ? `<div class="k-evidence">on: “${esc(c.quote)}”</div>` : ''}
      </div>`).join('')}` : ''}
    <div style="margin-top:1rem">
      <a class="dl-btn" href="/api/assignments/${encodeURIComponent(a.id)}/marked.docx">⭳ Download marked .docx (with Word comments)</a>
    </div>
  </div>`;
}

function renderMark(prefill) {
  const drafts = (STATE.assignments || []).filter(
    (a) => a.awaitingMark || a.predictedMark != null || a.type === 'draft');
  const mp = (STATE.knowledge && STATE.knowledge.markingProfile) || {};

  const list = drafts.length
    ? `<div class="card full"><table class="assign">
        <thead><tr><th>Draft</th><th>Module</th><th>Status</th><th></th></tr></thead>
        <tbody>${drafts.map((a) => `<tr>
          <td><span class="draft-open" data-id="${esc(a.id)}" style="cursor:pointer;color:var(--accent)">${esc(a.title)}</span></td>
          <td class="muted">${esc(a.module || '')}</td>
          <td>${a.predictedMark != null
            ? `<span class="pill good">predicted ${a.predictedMark}%</span> ${classPill(a.predictedClass)}`
            : '<span class="pill warn">awaiting mark</span>'}</td>
          <td>${a.predictedMark != null
            ? `<button class="mini-btn" data-open="${esc(a.id)}">view</button>`
            : `<button class="mini-btn primary-btn" data-mark="${esc(a.id)}">✦ Mark now</button>`}</td>
        </tr>`).join('')}</tbody></table></div>
        <div id="mark-status" class="muted" style="margin:.5rem 0"></div>`
    : '';

  view.innerHTML = `
    <div class="card full">
      <h2>Mark my draft — like your professor</h2>
      <p class="muted">${esc(mp.summary || 'Once you have marked work in the system, Claude builds a marking profile of how your professors grade — their priorities, voice and red lines — and applies it to your drafts.')}</p>
      <p class="muted" style="font-size:.82rem">Save a draft below, then hit <strong>✦ Mark now</strong> — the app runs your local Claude Code to mark it (needs the <code>claude</code> CLI installed &amp; logged in; takes up to a minute). No CLI? Open a terminal here and say <em>"mark my draft"</em> instead.</p>
      ${mp.priorities && mp.priorities.length ? `<div class="section-title">What the marker rewards</div>
        <ul class="list">${mp.priorities.map((p) => `<li class="kpoint">${esc(p)}</li>`).join('')}</ul>` : ''}
    </div>
    <div id="mark-drop-slot" style="margin-top:1rem"></div>
    ${drafts.length ? '<div class="section-title">Your drafts</div>' + list : ''}
    <div style="margin-top:1rem" id="mark-form-slot"></div>
  `;

  document.getElementById('mark-drop-slot').appendChild(
    dropZone('assignment', (record) => renderMark(record)));

  view.querySelectorAll('[data-open], .draft-open').forEach((el) =>
    el.addEventListener('click', () => showDetail(el.dataset.open || el.dataset.id)));

  view.querySelectorAll('[data-mark]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const id = btn.dataset.mark;
      const status = document.getElementById('mark-status');
      btn.disabled = true;
      btn.textContent = 'Marking…';
      if (status) status.textContent = 'Claude is marking your draft like your professor — this can take up to a minute…';
      try {
        const r = await fetch(`/api/assignments/${encodeURIComponent(id)}/automark`, { method: 'POST' });
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || 'Marking failed');
        STATE = await api('/api/overview');
        refreshFoot();
        showDetail(id); // jump straight to the marked report
      } catch (err) {
        if (status) status.innerHTML = `<span style="color:var(--bad)">Could not auto-mark: ${esc(err.message)}</span><br/>
          You can still mark it in a terminal: open this folder and run <code>claude</code>, then say "mark my draft".`;
        btn.disabled = false;
        btn.textContent = '✦ Mark now';
      }
    }));

  const slot = document.getElementById('mark-form-slot');
  slot.appendChild(document.getElementById('tpl-mark-form').content.cloneNode(true));
  const form = document.getElementById('mark-form');
  let editingId = prefill ? prefill.id : null;
  if (prefill) {
    const set = (n, v) => { const el = form.elements[n]; if (el && v != null) el.value = v; };
    set('title', prefill.title); set('module', prefill.module);
    set('essay', prefill.essay); set('question', prefill.question);
  }
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const payload = {
      id: editingId || undefined,
      title: fd.get('title'),
      module: fd.get('module') || undefined,
      type: 'draft',
      format: fd.get('format') || 'grademark',
      awaitingMark: true,
      needsReview: false,
      question: fd.get('question') || undefined,
      essay: fd.get('essay') || undefined,
      wordCount: fd.get('essay') ? fd.get('essay').split(/\s+/).filter(Boolean).length : undefined,
    };
    const msg = document.getElementById('mark-save-msg');
    try {
      await api('/api/assignments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      msg.textContent = 'Saved ✓ Hit "✦ Mark now" in the list above to mark it automatically.';
      STATE = await api('/api/overview');
      refreshFoot();
      renderMark();
    } catch (err) {
      msg.textContent = 'Error: ' + err.message;
    }
  });
}

// ---------- Add form ----------
function renderAddForm(prefill) {
  const tpl = document.getElementById('tpl-add-form');
  view.innerHTML = '';
  const dropSlot = document.createElement('div');
  view.appendChild(dropSlot);
  view.appendChild(tpl.content.cloneNode(true));
  const form = document.getElementById('add-form');
  const critRows = document.getElementById('criteria-rows');
  let editingId = null;

  // Drop zone: extract a file into a draft, then load it into this form.
  dropSlot.appendChild(dropZone('assignment', (record) => {
    [...tabs.children].forEach((b) => b.classList.toggle('active', b.dataset.tab === 'add'));
    renderAddForm(record);
  }));

  // Prefill from an ingested draft so the user just adds grade + feedback.
  if (prefill) {
    editingId = prefill.id || null;
    const set = (name, val) => { const el = form.elements[name]; if (el && val != null) el.value = val; };
    set('title', prefill.title);
    set('module', prefill.module);
    set('date', prefill.date);
    set('wordCount', prefill.wordCount);
    set('essay', prefill.essay);
    set('feedback', prefill.feedback);
    if (prefill.grade) { set('mark', prefill.grade.mark); set('outOf', prefill.grade.outOf); }
    const note = document.getElementById('save-msg');
    if (note) note.textContent = `Loaded “${prefill.title}” from your file — add the mark, feedback and rubric, then save.`;
  }

  document.getElementById('add-criterion').addEventListener('click', () => {
    const row = document.createElement('div');
    row.className = 'crit-row';
    row.innerHTML = `<input placeholder="Criterion (e.g. Critical Analysis)" data-c="name"/>
      <input type="number" placeholder="score" data-c="score"/>
      <input type="number" placeholder="/10" data-c="outOf"/>
      <input placeholder="comment" data-c="comment"/>
      <button type="button" title="remove">✕</button>`;
    row.querySelector('button').addEventListener('click', () => row.remove());
    critRows.appendChild(row);
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const criteria = [...critRows.querySelectorAll('.crit-row')].map((r) => {
      const g = (k) => r.querySelector(`[data-c="${k}"]`).value;
      return { name: g('name'), score: parseFloat(g('score')) || 0, outOf: parseFloat(g('outOf')) || 10, comment: g('comment') };
    }).filter((c) => c.name);
    const payload = {
      id: editingId || undefined,
      needsReview: editingId ? false : undefined,
      title: fd.get('title'),
      module: fd.get('module'),
      type: fd.get('type'),
      date: fd.get('date'),
      wordCount: fd.get('wordCount') ? parseInt(fd.get('wordCount'), 10) : undefined,
      grade: fd.get('mark') ? { mark: parseFloat(fd.get('mark')), outOf: parseFloat(fd.get('outOf')) || 100, scale: 'uk-percent' } : undefined,
      feedback: fd.get('feedback') || undefined,
      essay: fd.get('essay') || undefined,
      tags: fd.get('tags') ? fd.get('tags').split(',').map((s) => s.trim()).filter(Boolean) : [],
      criteria,
    };
    const msg = document.getElementById('save-msg');
    try {
      await api('/api/assignments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      msg.textContent = 'Saved ✓ reloading…';
      STATE = await api('/api/overview');
      document.getElementById('foot-status').textContent =
        `${STATE.analysis.totals.assignments} assignments · brain updated ${STATE.knowledge.updated} · ${STATE.knowledge.sessionsCount} learning sessions`;
      form.reset();
      critRows.innerHTML = '';
      setTimeout(() => { msg.textContent = ''; }, 2500);
    } catch (err) {
      msg.textContent = 'Error: ' + err.message;
    }
  });
}

load();
