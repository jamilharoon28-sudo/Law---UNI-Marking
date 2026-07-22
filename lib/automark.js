'use strict';

// Auto-marking bridge. The web app has no AI in it — the intelligence is Claude
// Code. This module lets the app invoke the locally-installed Claude Code CLI
// headlessly to mark a draft, so the user gets a mark without opening a separate
// terminal. It builds a marking prompt from the brain's markingProfile + rubric,
// runs `claude -p --output-format json`, and parses the returned markResult.
//
// Requires the Claude Code CLI on PATH and logged in (the same one the user runs
// interactively). If it is missing, the caller falls back to the manual flow.

const { spawn } = require('child_process');
const store = require('./store');

function findCli() {
  return process.env.CLAUDE_CLI || 'claude';
}

// Decide which marking scheme/format a draft should use.
function pickScheme(draft) {
  const hay = `${draft.rubric || ''} ${draft.format || ''} ${draft.type || ''} ${draft.module || ''}`.toLowerCase();
  if (draft.format === 'lawbridge' || draft.rubric === 'lawbridge-attendance-note' ||
      /lawbridge|attendance|skill/.test(hay)) {
    return { format: 'lawbridge', rubricId: 'lawbridge-attendance-note' };
  }
  return { format: 'grademark', rubricId: 'law-essay-standard' };
}

function buildPrompt(draft) {
  const k = store.getKnowledge();
  const mp = (k && k.markingProfile) || {};
  const scheme = pickScheme(draft);
  const rubric = store.getRubric(scheme.rubricId) || store.getRubric(mp.rubric || 'law-essay-standard') || {};
  const essay = String(draft.essay || '').trim();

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

  let schemaLines;
  if (scheme.format === 'lawbridge') {
    schemaLines = [
      'This is a LawBridge skills assessment, marked out of 25 across FIVE named dimensions (each /5).',
      'Output ONLY a single JSON object (no prose, no markdown fences) with exactly these keys:',
      '{',
      '  "format": "lawbridge",',
      '  "mark": <integer 0-25 = sum of the five dimension scores>,',
      '  "outOf": 25,',
      '  "markBand": <integer 1-5 = rounded mean of the dimension scores>,',
      '  "markLabel": "<Mark N · <band label from the rubric bands>>",',
      '  "dimensions": [{"name": "<exact rubric dimension name>", "score": <0-5>, "outOf": 5, "why": "<why this mark, referencing the draft>", "howToStrengthen": "<concrete fix>"}],',
      '  "overallDiagnosis": "<the single root professional gap>",',
      '  "whatYouDidWell": ["<specific strength>", "..."],',
      '  "prioritiesToImprove": [{"severity": "Critical Revision|Important Improvement|Refinement", "text": "<the fix>"}],',
      '  "nextAction": "<one concrete next step before redrafting>",',
      '  "inlineComments": [{"quote": "<EXACT substring copied verbatim from the draft>", "kind": "STRENGTH|SUGGESTION", "note": "<the margin comment>"}]',
      '}',
      'Include ALL FIVE dimensions in order. Give 6-12 inlineComments, each tagged STRENGTH or SUGGESTION, each quote copied EXACTLY from the draft so it anchors as a Word comment.',
    ];
  } else {
    schemaLines = [
      'This is a law essay, marked out of 100.',
      'Output ONLY a single JSON object (no prose, no markdown fences) with exactly these keys:',
      '{',
      '  "format": "grademark",',
      '  "mark": <integer 0-100>,',
      '  "outOf": 100,',
      '  "classification": "<1st|2:1|2:2|3rd|Fail>",',
      '  "criteria": [{"name": "<rubric criterion>", "score": <0-10>, "outOf": 10, "comment": "<one line>"}],',
      '  "general": "<detailed feedback in the marker\'s VOICE — several sentences, encouraging but firm, affirm what is earned then name the fix>",',
      '  "inlineComments": [{"ref": "Comment 1", "quote": "<EXACT substring copied verbatim from the draft>", "note": "<the comment>"}],',
      '  "topFix": "<the single highest-leverage change>"',
      '}',
      'Give 5-15 inlineComments. Each quote MUST be copied exactly from the draft. Apply the profile\'s red lines (OSCOLA, description-without-evaluation, presentation).',
    ];
  }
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

function runCli(prompt, timeoutMs) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(findCli(), ['-p', '--output-format', 'json'], {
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
      if (e.code === 'ENOENT') {
        reject(new Error('Claude Code CLI not found on PATH. Install it, or mark in a terminal ("mark my draft").'));
      } else {
        reject(e);
      }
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

module.exports = { autoMark, buildPrompt, extractJson, findCli };
