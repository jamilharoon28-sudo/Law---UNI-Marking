'use strict';

// Interactive CLI to add a marked assignment without opening the web app.
//   node scripts/add-assignment.js
// Answer the prompts; press Enter to skip optional fields.

const readline = require('readline');
const store = require('../lib/store');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => new Promise((res) => rl.question(q, (a) => res(a.trim())));

async function main() {
  console.log('\n  Add a marked assignment (Enter to skip optional fields)\n');
  const title = await ask('  Title*: ');
  if (!title) {
    console.log('  A title is required. Aborting.');
    rl.close();
    return;
  }
  const module = await ask('  Module: ');
  const type = (await ask('  Type [essay]: ')) || 'essay';
  const date = await ask('  Date (YYYY-MM-DD): ');
  const mark = await ask('  Mark: ');
  const outOf = (await ask('  Out of [100]: ')) || '100';
  const wordCount = await ask('  Word count: ');
  const feedback = await ask('  Paste tutor feedback (one line, or skip): ');
  const tags = await ask('  Tags (comma separated): ');

  const criteria = [];
  console.log('\n  Rubric criteria — leave name blank to finish.');
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const name = await ask('    Criterion name: ');
    if (!name) break;
    const score = await ask('    Score: ');
    const cOutOf = (await ask('    Out of [10]: ')) || '10';
    const comment = await ask('    Comment: ');
    criteria.push({
      name,
      score: parseFloat(score) || 0,
      outOf: parseFloat(cOutOf) || 10,
      comment,
    });
  }

  const a = {
    title,
    module: module || undefined,
    type,
    date: date || undefined,
    wordCount: wordCount ? parseInt(wordCount, 10) : undefined,
    grade: mark ? { mark: parseFloat(mark), outOf: parseFloat(outOf), scale: 'uk-percent' } : undefined,
    feedback: feedback || undefined,
    tags: tags ? tags.split(',').map((s) => s.trim()).filter(Boolean) : [],
    criteria,
  };

  const saved = store.saveAssignment(a);
  console.log(`\n  Saved as data/assignments/${saved.id}.json`);
  console.log('  Tip: paste your full essay + feedback into that file, then ask Claude Code to study it.\n');
  rl.close();
}

main().catch((err) => {
  console.error('Error:', err.message);
  rl.close();
  process.exit(1);
});
