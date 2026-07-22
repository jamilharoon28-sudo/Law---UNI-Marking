'use strict';

// Deterministic analysis engine. This computes the "hard" numbers (trends,
// averages, correlations, feedback themes) from the raw assignment data.
// The qualitative learning lives in data/knowledge.json, curated across
// Claude Code sessions. Together they are the system's understanding.

// Words ignored when mining feedback for recurring themes.
const STOPWORDS = new Set(
  ('a an the and or but of to in on at for with as is are was were be been being ' +
    'this that these those it its your you have has had do does did not no yes ' +
    'more most some any all can could would should will shall may might must ' +
    'i you he she they we me my our their his her them us if then than so such ' +
    'very much good well also however which who whom whose what when where how ' +
    'here there about into over under out up down off again further once because ' +
    'while too own same other essay work piece assignment mark grade paragraph ' +
    'point points make made makes need needs use used using see seen show shown ' +
    'part parts section overall generally particular')
    .split(' ')
);

// Feedback signal lexicon: recurring markers tutors use. Each maps a canonical
// theme to the trigger words. This lets the engine surface WHAT keeps coming up.
const THEME_LEXICON = {
  'critical analysis': ['critical', 'analysis', 'analyse', 'analytical', 'critique', 'evaluate', 'evaluation'],
  'structure': ['structure', 'structured', 'organisation', 'organization', 'flow', 'signposting', 'coherent', 'coherence'],
  'authority / citation': ['authority', 'citation', 'cite', 'oscola', 'reference', 'referencing', 'footnote', 'source', 'sources'],
  'case law': ['case', 'cases', 'precedent', 'ratio', 'obiter', 'judgment', 'judgement'],
  'legislation / statute': ['statute', 'statutory', 'legislation', 'section', 'act', 'provision'],
  'argument / thesis': ['argument', 'thesis', 'contention', 'position', 'persuasive', 'convincing'],
  'clarity / expression': ['clarity', 'clear', 'unclear', 'expression', 'concise', 'verbose', 'wordy', 'readable'],
  'depth / detail': ['depth', 'superficial', 'detail', 'detailed', 'develop', 'developed', 'undeveloped', 'expand'],
  'application': ['apply', 'application', 'applied', 'problem', 'irac', 'scenario'],
  'grammar / proofreading': ['grammar', 'spelling', 'typo', 'typos', 'proofread', 'punctuation', 'sentence'],
  'relevance / focus': ['relevance', 'relevant', 'irrelevant', 'focus', 'focused', 'question', 'off-topic', 'tangent'],
  'conclusion': ['conclusion', 'concluding', 'concludes', 'summarise', 'summarize'],
  'introduction': ['introduction', 'introduce', 'opening', 'roadmap'],
  'originality / insight': ['original', 'originality', 'insight', 'insightful', 'nuance', 'nuanced', 'sophisticated'],
  'engagement with literature': ['literature', 'academic', 'commentary', 'scholarship', 'journal', 'reading', 'wider'],
};

const POSITIVE = new Set(
  ('excellent strong good clear well thorough impressive sophisticated nuanced ' +
    'insightful persuasive convincing coherent solid confident accurate precise ' +
    'compelling effective') .split(' ')
);
const NEGATIVE = new Set(
  ('weak unclear lacking limited superficial poor confused vague descriptive ' +
    'insufficient underdeveloped inconsistent misunderstood incorrect error ' +
    'errors misses missed avoid overlong repetitive muddled') .split(' ')
);

function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

// Normalise any grade onto a 0-100 scale so trends are comparable.
function toPercent(grade) {
  if (!grade || typeof grade !== 'object') return null;
  if (typeof grade.mark === 'number') {
    const outOf = typeof grade.outOf === 'number' && grade.outOf > 0 ? grade.outOf : 100;
    return (grade.mark / outOf) * 100;
  }
  return null;
}

function ukClassification(pct) {
  if (pct == null) return null;
  if (pct >= 70) return '1st';
  if (pct >= 60) return '2:1';
  if (pct >= 50) return '2:2';
  if (pct >= 40) return '3rd';
  return 'Fail';
}

function mean(arr) {
  const nums = arr.filter((n) => typeof n === 'number' && !Number.isNaN(n));
  if (!nums.length) return null;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

function round(n, dp = 1) {
  if (n == null) return null;
  const f = Math.pow(10, dp);
  return Math.round(n * f) / f;
}

// Linear regression slope (least squares) — the "trend" direction.
function slope(points) {
  const pts = points.filter((p) => typeof p.y === 'number');
  const n = pts.length;
  if (n < 2) return 0;
  const xs = pts.map((_, i) => i);
  const ys = pts.map((p) => p.y);
  const mx = mean(xs);
  const my = mean(ys);
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) ** 2;
  }
  return den === 0 ? 0 : num / den;
}

function trendLabel(s) {
  if (s > 1.2) return 'improving';
  if (s < -1.2) return 'declining';
  return 'steady';
}

function analyse(assignments) {
  const graded = assignments
    .map((a) => ({ ...a, pct: toPercent(a.grade) }))
    .filter((a) => a.pct != null)
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));

  // --- Grade trend over time (chronological) ---
  const timeline = graded.map((a) => ({
    id: a.id,
    title: a.title,
    module: a.module || 'Unknown',
    date: a.date || '',
    pct: round(a.pct),
    classification: ukClassification(a.pct),
  }));

  const overallAvg = round(mean(graded.map((a) => a.pct)));
  const gradeSlope = slope(timeline.map((t) => ({ y: t.pct })));
  const recent = timeline.slice(-3);
  const early = timeline.slice(0, 3);
  const momentum =
    recent.length && early.length
      ? round(mean(recent.map((t) => t.pct)) - mean(early.map((t) => t.pct)))
      : null;

  // --- Averages by module ---
  const byModule = {};
  for (const a of graded) {
    const m = a.module || 'Unknown';
    (byModule[m] = byModule[m] || []).push(a.pct);
  }
  const modules = Object.entries(byModule)
    .map(([name, pcts]) => ({
      name,
      count: pcts.length,
      avg: round(mean(pcts)),
      classification: ukClassification(mean(pcts)),
    }))
    .sort((a, b) => b.avg - a.avg);

  // --- Averages by rubric criterion ---
  const critMap = {};
  for (const a of graded) {
    for (const c of a.criteria || []) {
      if (!c.name || typeof c.score !== 'number') continue;
      const outOf = typeof c.outOf === 'number' && c.outOf > 0 ? c.outOf : 10;
      const pct = (c.score / outOf) * 100;
      const key = c.name.trim();
      (critMap[key] = critMap[key] || { pcts: [], order: [] }).pcts.push(pct);
      critMap[key].order.push({ date: a.date || '', y: pct });
    }
  }
  const criteria = Object.entries(critMap)
    .map(([name, { pcts, order }]) => {
      order.sort((x, y) => String(x.date).localeCompare(String(y.date)));
      return {
        name,
        count: pcts.length,
        avgPct: round(mean(pcts)),
        trend: trendLabel(slope(order)),
      };
    })
    .sort((a, b) => a.avgPct - b.avgPct); // weakest first — where to focus
  const strongestCriteria = [...criteria].sort((a, b) => b.avgPct - a.avgPct);

  // --- Feedback theme mining ---
  const themeStats = {};
  for (const key of Object.keys(THEME_LEXICON)) {
    themeStats[key] = { theme: key, count: 0, positive: 0, negative: 0, examples: [] };
  }
  for (const a of graded) {
    const text = [a.feedback, ...(a.criteria || []).map((c) => c.comment)]
      .filter(Boolean)
      .join(' ');
    if (!text) continue;
    const tokens = tokenize(text);
    const tokenSet = new Set(tokens);
    for (const [theme, triggers] of Object.entries(THEME_LEXICON)) {
      const hit = triggers.some((t) => tokenSet.has(t));
      if (!hit) continue;
      const st = themeStats[theme];
      st.count += 1;
      // Sentiment: look at words near the trigger across the whole feedback.
      let pos = 0;
      let neg = 0;
      for (const tok of tokens) {
        if (POSITIVE.has(tok)) pos += 1;
        if (NEGATIVE.has(tok)) neg += 1;
      }
      if (pos >= neg) st.positive += 1;
      else st.negative += 1;
      if (st.examples.length < 3) st.examples.push({ id: a.id, title: a.title });
    }
  }
  const themes = Object.values(themeStats)
    .filter((t) => t.count > 0)
    .sort((a, b) => b.count - a.count);

  // Most frequent meaningful words in feedback (raw signal).
  const wordFreq = {};
  for (const a of graded) {
    for (const tok of tokenize(a.feedback)) {
      if (tok.length < 4 || STOPWORDS.has(tok)) continue;
      wordFreq[tok] = (wordFreq[tok] || 0) + 1;
    }
  }
  const topWords = Object.entries(wordFreq)
    .map(([word, count]) => ({ word, count }))
    .filter((w) => w.count > 1)
    .sort((a, b) => b.count - a.count)
    .slice(0, 20);

  // --- Word count vs grade (does length help you?) ---
  const withWords = graded.filter((a) => typeof a.wordCount === 'number' && a.wordCount > 0);
  let wordCountInsight = null;
  if (withWords.length >= 3) {
    const xs = withWords.map((a) => a.wordCount);
    const ys = withWords.map((a) => a.pct);
    const mx = mean(xs);
    const my = mean(ys);
    let num = 0;
    let dx = 0;
    let dy = 0;
    for (let i = 0; i < xs.length; i++) {
      num += (xs[i] - mx) * (ys[i] - my);
      dx += (xs[i] - mx) ** 2;
      dy += (ys[i] - my) ** 2;
    }
    const r = dx && dy ? num / Math.sqrt(dx * dy) : 0;
    wordCountInsight = { correlation: round(r, 2), samples: withWords.length };
  }

  return {
    generatedAt: new Date().toISOString(),
    totals: {
      assignments: assignments.length,
      graded: graded.length,
      overallAvg,
      overallClassification: ukClassification(overallAvg),
      trend: trendLabel(gradeSlope),
      momentum, // +/- percentage points, recent 3 vs first 3
    },
    timeline,
    modules,
    criteria, // weakest first
    strongestCriteria,
    themes,
    topWords,
    wordCountInsight,
  };
}

// Mine reference material (model answers, first-class exemplars, marking
// schemes) for the qualities strong answers emphasise. Pairing this with the
// user's feedback themes reveals the gap: what top work does that they don't.
function analyseExemplars(exemplars) {
  const list = exemplars || [];
  const themeCount = {};
  for (const key of Object.keys(THEME_LEXICON)) themeCount[key] = 0;
  const byModule = {};
  const byKind = {};

  for (const e of list) {
    const mod = e.module || 'General';
    byModule[mod] = (byModule[mod] || 0) + 1;
    const kind = e.kind || 'model-answer';
    byKind[kind] = (byKind[kind] || 0) + 1;

    const text = [e.text, e.whyItsGood, e.title].filter(Boolean).join(' ');
    if (!text) continue;
    const tokenSet = new Set(tokenize(text));
    for (const [theme, triggers] of Object.entries(THEME_LEXICON)) {
      if (triggers.some((t) => tokenSet.has(t))) themeCount[theme] += 1;
    }
  }

  const themes = Object.entries(themeCount)
    .filter(([, c]) => c > 0)
    .map(([theme, count]) => ({ theme, count }))
    .sort((a, b) => b.count - a.count);

  return {
    count: list.length,
    themes,
    modules: Object.entries(byModule).map(([name, count]) => ({ name, count })),
    kinds: Object.entries(byKind).map(([kind, count]) => ({ kind, count })),
  };
}

// The gap to a top answer: a theme that strong answers lean on AND where the
// user is objectively weak. Weakness is read from two signals — low rubric
// scores (hard numbers) and negatively-toned feedback (softer) — so the panel
// works even before much feedback text exists. Themes are ranked by how weak
// the user is on them.
function findGaps(analysis, exemplarAnalysis) {
  if (!analysis || !exemplarAnalysis) return [];

  const exemplarThemes = new Map(
    (exemplarAnalysis.themes || []).map((t) => [t.theme, t.count])
  );
  if (!exemplarThemes.size) return [];

  const themeKeys = Object.keys(THEME_LEXICON);
  const gaps = new Map();

  // Signal 1 — weak rubric criteria (objective). Match a criterion name to a
  // theme when the theme's trigger words appear in the criterion name.
  for (const c of analysis.criteria || []) {
    if (c.avgPct == null || c.avgPct >= 60) continue; // below a 2:1 on that criterion
    const nameTokens = new Set(tokenize(c.name));
    for (const theme of themeKeys) {
      if (!exemplarThemes.has(theme)) continue;
      const hit = THEME_LEXICON[theme].some((t) => nameTokens.has(t));
      if (!hit) continue;
      const g = gaps.get(theme) || { theme, exemplarCount: exemplarThemes.get(theme), weakScore: null, flaggedInFeedback: 0 };
      g.weakScore = g.weakScore == null ? c.avgPct : Math.min(g.weakScore, c.avgPct);
      gaps.set(theme, g);
    }
  }

  // Signal 2 — negatively-toned feedback themes (softer).
  for (const t of analysis.themes || []) {
    if (!exemplarThemes.has(t.theme)) continue;
    if (t.count > 0 && t.negative >= t.positive) {
      const g = gaps.get(t.theme) || { theme: t.theme, exemplarCount: exemplarThemes.get(t.theme), weakScore: null, flaggedInFeedback: 0 };
      g.flaggedInFeedback = t.negative || t.count;
      gaps.set(t.theme, g);
    }
  }

  return [...gaps.values()].sort((a, b) => {
    const aw = a.weakScore == null ? 100 : a.weakScore;
    const bw = b.weakScore == null ? 100 : b.weakScore;
    if (aw !== bw) return aw - bw; // weakest score first
    return b.flaggedInFeedback - a.flaggedInFeedback;
  });
}

module.exports = {
  analyse,
  analyseExemplars,
  findGaps,
  toPercent,
  ukClassification,
  THEME_LEXICON,
};
