'use strict';

// Turns a dropped file (its name + bytes) into a structured draft record.
// The mechanical part — pull the text out of the file — is done here. The
// *intelligent* part (reading that text to find the grade, feedback, rubric
// scores, and whether it is the user's work or a model answer) is done by
// Claude Code in a session. Ingested records are therefore marked
// needsReview:true so nothing silently pretends to be fully processed.

const fs = require('fs');
const path = require('path');
const { extractText } = require('./docx');
const store = require('./store');

const INBOX = path.join(store.DATA, 'inbox');
const PROCESSED = path.join(INBOX, '_processed');

function ensureInbox() {
  fs.mkdirSync(INBOX, { recursive: true });
  fs.mkdirSync(PROCESSED, { recursive: true });
}

function titleFromFilename(filename) {
  const base = String(filename).replace(/\.[^.]+$/, '');
  const words = base.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// Filename hints let a folder-drop route itself without asking.
function guessTarget(filename) {
  const f = String(filename).toLowerCase();
  if (/(model|exemplar|first[-\s]?class|distinction|marking\s?scheme|scheme|specimen|sample\s?answer)/.test(f)) {
    return 'exemplar';
  }
  return 'assignment';
}

function guessModule(text) {
  const modules = [
    'Contract Law', 'Tort Law', 'Criminal Law', 'Public Law', 'Constitutional Law',
    'Land Law', 'Property Law', 'Equity', 'Trusts', 'EU Law', 'Human Rights',
    'Company Law', 'Commercial Law', 'Jurisprudence', 'Evidence', 'Family Law',
  ];
  const head = String(text).slice(0, 1500).toLowerCase();
  for (const m of modules) {
    if (head.includes(m.toLowerCase())) return m;
  }
  return undefined;
}

// Create a draft record from raw file bytes. target: 'assignment' | 'exemplar'
// | 'auto'. Returns { kind, record }.
function ingestBuffer(filename, buffer, target = 'auto') {
  const text = extractText(filename, buffer);
  if (!text || !text.trim()) {
    throw new Error(`No text could be extracted from "${filename}".`);
  }
  const chosen = target === 'auto' ? guessTarget(filename) : target;
  const title = titleFromFilename(filename);
  const module = guessModule(text);

  if (chosen === 'exemplar') {
    const record = store.saveExemplar({
      title,
      module,
      kind: guessTarget(filename) === 'exemplar' ? 'model-answer' : 'model-answer',
      type: 'essay',
      source: `Ingested from ${filename}`,
      text,
      sourceFile: filename,
      needsReview: true,
    });
    return { kind: 'exemplar', record };
  }

  const record = store.saveAssignment({
    title,
    module,
    type: 'essay',
    essay: text,
    sourceFile: filename,
    needsReview: true,
    wordCount: text.split(/\s+/).filter(Boolean).length,
  });
  return { kind: 'assignment', record };
}

// Process everything sitting in data/inbox/ (used by the CLI and the watcher).
function processInbox(onItem) {
  ensureInbox();
  const files = fs
    .readdirSync(INBOX)
    .filter((f) => !f.startsWith('_') && !f.startsWith('.') && /\.(docx|txt|md|markdown)$/i.test(f));
  const results = [];
  for (const f of files) {
    const full = path.join(INBOX, f);
    try {
      const buffer = fs.readFileSync(full);
      const out = ingestBuffer(f, buffer, 'auto');
      fs.renameSync(full, path.join(PROCESSED, f));
      results.push({ file: f, ...out });
      if (onItem) onItem({ file: f, ...out });
    } catch (err) {
      results.push({ file: f, error: err.message });
      if (onItem) onItem({ file: f, error: err.message });
    }
  }
  return results;
}

module.exports = { INBOX, PROCESSED, ensureInbox, ingestBuffer, processInbox, titleFromFilename, guessTarget };
