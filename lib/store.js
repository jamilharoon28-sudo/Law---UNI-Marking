'use strict';

// Data access layer. Everything lives in plain JSON/text files so that a
// Claude Code terminal session can read, grep, and reason over it directly.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DATA = path.join(ROOT, 'data');
const ASSIGNMENTS = path.join(DATA, 'assignments');
const RUBRICS = path.join(DATA, 'rubrics');
const EXEMPLARS = path.join(DATA, 'exemplars');
const KNOWLEDGE = path.join(DATA, 'knowledge.json');

const INBOX = path.join(DATA, 'inbox');

function ensureDirs() {
  for (const d of [DATA, ASSIGNMENTS, RUBRICS, EXEMPLARS, INBOX]) {
    fs.mkdirSync(d, { recursive: true });
  }
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw new Error(`Could not parse ${path.basename(file)}: ${err.message}`);
  }
}

function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

// ---- Assignments -----------------------------------------------------------

function listAssignments() {
  ensureDirs();
  const files = fs
    .readdirSync(ASSIGNMENTS)
    .filter((f) => f.endsWith('.json'))
    .sort();
  const items = files
    .map((f) => readJson(path.join(ASSIGNMENTS, f), null))
    .filter(Boolean);
  // Newest first by date, then title.
  items.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  return items;
}

function getAssignment(id) {
  return readJson(path.join(ASSIGNMENTS, `${id}.json`), null);
}

function slugify(str) {
  return String(str)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 80);
}

function saveAssignment(a) {
  ensureDirs();
  if (!a.title) throw new Error('Assignment needs a title');
  if (!a.id) {
    const datePart = (a.date || '').slice(0, 10);
    a.id = slugify(`${datePart}-${a.module || ''}-${a.title}`);
  }
  a.updated = new Date().toISOString().slice(0, 10);
  writeJson(path.join(ASSIGNMENTS, `${a.id}.json`), a);
  return a;
}

function deleteAssignment(id) {
  const file = path.join(ASSIGNMENTS, `${id}.json`);
  if (fs.existsSync(file)) {
    fs.unlinkSync(file);
    return true;
  }
  return false;
}

// ---- Rubrics ---------------------------------------------------------------

function listRubrics() {
  ensureDirs();
  return fs
    .readdirSync(RUBRICS)
    .filter((f) => f.endsWith('.json'))
    .map((f) => readJson(path.join(RUBRICS, f), null))
    .filter(Boolean);
}

function getRubric(id) {
  return readJson(path.join(RUBRICS, `${id}.json`), null);
}

// ---- Exemplars (model answers / first-class examples / marking schemes) ----
// Reference material that is NOT the user's own marked work — it is the target
// to aim at. Claude learns "what excellent looks like" from these and coaches
// the user toward the gap between their work and the exemplar.

function listExemplars() {
  ensureDirs();
  return fs
    .readdirSync(EXEMPLARS)
    .filter((f) => f.endsWith('.json'))
    .map((f) => readJson(path.join(EXEMPLARS, f), null))
    .filter(Boolean)
    .sort((a, b) => String(a.module || '').localeCompare(String(b.module || '')));
}

function getExemplar(id) {
  return readJson(path.join(EXEMPLARS, `${id}.json`), null);
}

function saveExemplar(e) {
  ensureDirs();
  if (!e.title) throw new Error('Exemplar needs a title');
  if (!e.kind) e.kind = 'model-answer';
  if (!e.id) e.id = slugify(`${e.module || ''}-${e.kind}-${e.title}`);
  e.updated = new Date().toISOString().slice(0, 10);
  writeJson(path.join(EXEMPLARS, `${e.id}.json`), e);
  return e;
}

function deleteExemplar(id) {
  const file = path.join(EXEMPLARS, `${id}.json`);
  if (fs.existsSync(file)) {
    fs.unlinkSync(file);
    return true;
  }
  return false;
}

// ---- Knowledge ("the brain") ----------------------------------------------

function emptyKnowledge() {
  return {
    updated: new Date().toISOString().slice(0, 10),
    sessionsCount: 0,
    profile: {
      summary:
        'No sessions yet. Add your marked work, then run a Claude Code session ' +
        'and ask me to "study my marks" so I can populate this.',
      currentClassification: null,
      targetClassification: null,
    },
    strengths: [],
    weaknesses: [],
    recurringFeedback: [],
    styleGuide: [],
    criteriaInsights: [],
    exemplarInsights: [],
    markingProfile: {
      summary: '',
      rubric: 'law-essay-standard',
      priorities: [],
      voice: '',
      redLines: [],
      calibration: [],
    },
    goals: [],
    changelog: [],
  };
}

function getKnowledge() {
  return readJson(KNOWLEDGE, emptyKnowledge());
}

function saveKnowledge(k) {
  k.updated = new Date().toISOString().slice(0, 10);
  writeJson(KNOWLEDGE, k);
  return k;
}

module.exports = {
  ROOT,
  DATA,
  ASSIGNMENTS,
  RUBRICS,
  INBOX,
  KNOWLEDGE,
  ensureDirs,
  readJson,
  writeJson,
  slugify,
  listAssignments,
  getAssignment,
  saveAssignment,
  deleteAssignment,
  listRubrics,
  getRubric,
  EXEMPLARS,
  listExemplars,
  getExemplar,
  saveExemplar,
  deleteExemplar,
  getKnowledge,
  saveKnowledge,
  emptyKnowledge,
};
