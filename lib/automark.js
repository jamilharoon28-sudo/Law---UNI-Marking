'use strict';

// Auto-marking bridge. The web app has no AI in it — the intelligence is Claude
// Code. This module lets the app invoke the locally-installed Claude Code CLI
// headlessly to mark a draft, so the user gets a mark without opening a separate
// terminal. It builds a marking prompt from the brain's markingProfile + rubric,
// runs `claude -p --output-format json`, and parses the returned markResult.
//
// Requires the Claude Code CLI on PATH and logged in (the same one the user runs
// interactively). If it is missing, the caller falls back to the manual flow.

const { spawn, execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const store = require('./store');

let CACHED_CLI = null;

// Resolve the Claude Code binary robustly. PATH is often stripped for processes
// not launched from an interactive shell (e.g. a double-clicked app), so we also
// check common install locations and ask the user's login shell where it is.
function resolveCli() {
  if (CACHED_CLI) return CACHED_CLI;

  const candidates = [];
  if (process.env.CLAUDE_CLI) candidates.push(process.env.CLAUDE_CLI);

  const home = os.homedir();
  candidates.push(
    path.join(home, '.claude', 'local', 'claude'),
    path.join(home, '.local', 'bin', 'claude'),
    path.join(home, '.npm-global', 'bin', 'claude'),
    path.join(home, 'bin', 'claude'),
    '/opt/homebrew/bin/claude',
    '/usr/local/bin/claude',
    '/usr/bin/claude',
    path.join(path.dirname(process.execPath), 'claude') // alongside node
  );

  for (const c of candidates) {
    try { if (c && fs.existsSync(c) && fs.statSync(c).isFile()) { CACHED_CLI = c; return c; } } catch (e) { /* ignore */ }
  }

  // Ask the user's shell where claude is. Try login (-lc, sources .zprofile/
  // .profile) and interactive (-ic, sources .zshrc where macOS users often set
  // PATH). Timeouts guard against any hang; stderr is discarded.
  const shell = process.env.SHELL || '/bin/zsh';
  for (const flags of ['-lc', '-ic']) {
    try {
      const out = execSync(`${shell} ${flags} 'command -v claude'`, {
        encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 6000,
      }).trim().split('\n').pop().trim();
      if (out && fs.existsSync(out)) { CACHED_CLI = out; return out; }
    } catch (e) { /* try next */ }
  }

  return null; // not found
}

function findCli() {
  return resolveCli() || 'claude';
}

function buildPrompt(draft) {
  const k = store.getKnowledge();
  const mp = (k && k.markingProfile) || {};
  // Always mark like the real professor whose marking we learned (the BL1105 78).
  const rubric = store.getRubric(mp.rubric || 'aston-bl1105-law-essay') ||
    store.getRubric('law-essay-standard') || {};
  const essay = String(draft.essay || '').trim();
  const scheme = { format: 'grademark' };

  const head = [
    'You are marking a university law student\'s draft EXACTLY like their own assessor marks.',
    'Be honest and calibrated — do NOT inflate. This is a coaching prediction, not an official grade.',
    '',
    'MARKER PROFILE (voice, priorities, red lines):',
    JSON.stringify(mp, null, 2),
    '',
    'RUBRIC:',
    JSON.stringify(rubric, null, 2),
    '',
    'STUDENT PROFILE (known strengths/weaknesses to coach against):',
    JSON.stringify({ strengths: k.strengths, weaknesses: k.weaknesses, styleGuide: k.styleGuide }, null, 2),
    '',
    draft.question ? 'ASSESSMENT QUESTION / BRIEF: ' + draft.question : '',
    '',
    'THE DRAFT TO MARK:',
    '"""',
    essay,
    '"""',
    '',
  ].filter((l) => l !== null);

  const schemaLines = [
    'Mark it EXACTLY like the professor whose marking is captured in the profile above (the real 78/100 First on BL1105).',
    'Output ONLY a single JSON object (no prose, no markdown fences) with exactly these keys:',
    '{',
    '  "format": "grademark",',
    '  "mark": <integer 0-100>,',
    '  "outOf": 100,',
    '  "classification": "<1st|2:1|2:2|3rd|Fail>",',
    '  "criteria": [{"name": "<rubric criterion>", "score": <0-10>, "outOf": 10, "comment": "<one line>"}],',
    '  "general": "<DETAILED feedback in the professor\'s VOICE — several sentences: affirm what is earned, then name the fix firmly, close on their potential>",',
    '  "inlineComments": [{"ref": "Comment 1", "quote": "<EXACT substring copied verbatim from the draft>", "note": "<the margin comment>"}],',
    '  "topFix": "<the single highest-leverage change>"',
    '}',
    'Give 6-15 inlineComments spread across the draft — each quote copied EXACTLY from the draft so it anchors as a margin comment. Apply the professor\'s red lines (OSCOLA, description-without-evaluation, presentation). Do NOT inflate — calibrate to the 78 anchor.',
  ];
  return head.concat(schemaLines).join('\n');
}

function extractJson(text) {
  if (!text) return null;
  // Strip code fences if present.
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text;
  // Find the first balanced {...} block.
  const start = candidate.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  for (let i = start; i < candidate.length; i++) {
    if (candidate[i] === '{') depth++;
    else if (candidate[i] === '}') {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(candidate.slice(start, i + 1));
        } catch (e) {
          return null;
        }
      }
    }
  }
  return null;
}

const NOT_FOUND_MSG =
  'Claude Code CLI not found. Install it (macOS/Linux): curl -fsSL https://claude.ai/install.sh | bash — then run `claude` once to log in. ' +
  'If it IS installed, the app just can\'t see it on PATH: start the app with  CLAUDE_CLI="$(which claude)" node server.js  (or run node server.js from the same terminal where `which claude` works).';

function runCli(prompt, timeoutMs) {
  return new Promise((resolve, reject) => {
    const cli = resolveCli();
    if (!cli) return reject(new Error(NOT_FOUND_MSG));
    let child;
    try {
      child = spawn(cli, ['-p', '--output-format', 'json'], {
        cwd: store.ROOT,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) {
      return reject(new Error('Could not start the Claude Code CLI: ' + err.message));
    }
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('Marking timed out. Try again, or mark in a terminal session.'));
    }, timeoutMs || 180000);

    child.on('error', (e) => {
      clearTimeout(timer);
      if (e.code === 'ENOENT') reject(new Error(NOT_FOUND_MSG));
      else reject(e);
    });
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        return reject(new Error('Claude Code exited (' + code + '). ' + (err.trim() || 'Is it logged in? Run `claude` once to authenticate.')));
      }
      resolve(out);
    });
    child.stdin.write(prompt);
    child.stdin.end();
  });
}

// Mark a draft record. Returns a validated markResult object.
async function autoMark(draft, opts = {}) {
  if (!draft || !String(draft.essay || '').trim()) {
    throw new Error('This draft has no text to mark.');
  }
  const prompt = buildPrompt(draft);
  const raw = await runCli(prompt, opts.timeoutMs);

  // `claude --output-format json` wraps the reply in an envelope; the model's
  // text is in `.result`. Fall back to treating stdout as the text itself.
  let modelText = raw;
  try {
    const env = JSON.parse(raw);
    if (env && typeof env.result === 'string') modelText = env.result;
    else if (env && env.mark != null) return validate(env); // model returned bare JSON
  } catch (e) { /* not an envelope; use raw */ }

  const parsed = extractJson(modelText);
  if (!parsed) throw new Error('Could not parse a mark from Claude\'s response.');
  return validate(parsed);
}

function validate(m) {
  const date = (() => { try { return new Date().toISOString().slice(0, 10); } catch (e) { return ''; } })();
  const markedBy = 'UNI Marks (Claude, auto-marked)';
  const mark = typeof m.mark === 'number' ? Math.round(m.mark) : null;
  if (mark == null) throw new Error('Claude did not return a numeric mark.');
  const inlineComments = Array.isArray(m.inlineComments) ? m.inlineComments : [];

  if (m.format === 'lawbridge') {
    return {
      format: 'lawbridge',
      markedBy, date,
      mark,
      outOf: m.outOf || 25,
      markBand: typeof m.markBand === 'number' ? m.markBand : null,
      markLabel: m.markLabel || '',
      dimensions: Array.isArray(m.dimensions) ? m.dimensions : [],
      overallDiagnosis: m.overallDiagnosis || '',
      whatYouDidWell: Array.isArray(m.whatYouDidWell) ? m.whatYouDidWell : [],
      prioritiesToImprove: Array.isArray(m.prioritiesToImprove) ? m.prioritiesToImprove : [],
      nextAction: m.nextAction || '',
      inlineComments,
    };
  }
  return {
    format: 'grademark',
    markedBy, date,
    mark,
    outOf: m.outOf || 100,
    classification: m.classification || null,
    criteria: Array.isArray(m.criteria) ? m.criteria : [],
    general: m.general || '',
    inlineComments,
    topFix: m.topFix || '',
  };
}

module.exports = { autoMark, buildPrompt, extractJson, findCli, resolveCli };
