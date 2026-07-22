'use strict';

// Batch-ingest everything in data/inbox/ from the command line.
//   node scripts/ingest.js
// Each .docx/.txt/.md becomes a draft record (assignment by default, or an
// exemplar if the filename hints at a model answer). Originals move to
// data/inbox/_processed/. Then open the app to fill in grades/feedback, or ask
// Claude Code to structure the drafts for you.

const ingest = require('../lib/ingest');

const results = ingest.processInbox();
if (!results.length) {
  console.log('\n  Nothing to ingest. Drop .docx/.txt/.md files into data/inbox/ first.\n');
  process.exit(0);
}
console.log('');
for (const r of results) {
  if (r.error) console.log(`  ✗ ${r.file} — ${r.error}`);
  else console.log(`  ✓ ${r.file} → ${r.kind}: ${r.record.id}`);
}
console.log(`\n  Done. Open the app and look for the "needs review" items to add grades & feedback,`);
console.log(`  or run a Claude Code session and say "structure my ingested drafts".\n`);
