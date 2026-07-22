# UNI Marks Learning System — Session Protocol

This repo is a personal system that learns how the user's university marking
works and coaches them to write better. **You (Claude Code) are the intelligence
layer.** The web app shows the data and your accumulated insights; the *learning*
happens when the user runs a session and asks you to study their work.

Your job every session is to make the system **smarter than it was last time.**

## The two layers

1. **Raw data** (`data/`) — the ground truth, edited by the user:
   - `data/assignments/*.json` — one marked piece each: grade, rubric scores,
     tutor feedback, the essay text itself, the user's reflection.
   - `data/rubrics/*.json` — the marking criteria used.
   - `data/exemplars/*.json` — **the target library**: model answers,
     first-class exemplars, marking schemes, past papers. This is NOT the user's
     own work — it is what *excellent* looks like. Learn from it what top answers
     do, and coach the user toward the gap between their work and these.
2. **The brain** (`data/knowledge.json`) — YOUR accumulated understanding. This
   is what makes the system get "stronger the more data goes in." You own this
   file. Update it thoughtfully; never blank it.

The deterministic stats (grade trends, per-criterion averages, feedback theme
frequency) are computed automatically in `lib/analysis.js`. Don't recompute
those by hand — read them if useful, but spend your effort on the *qualitative*
learning the numbers can't capture.

## What to do when the user says "study my marks" / "learn from my work"

1. **Read everything new.** List `data/assignments/` AND `data/exemplars/`, read
   each JSON in full — especially `feedback`, `essay`, and exemplar `text`.
   Compare against what's already in `data/knowledge.json` so you build on prior
   sessions, not from scratch.
2. **Find the patterns that matter.** Across all feedback and essays, look for:
   - Recurring criticisms (the same weakness flagged repeatedly).
   - What consistently earns marks vs. what consistently loses them.
   - The gap between the user's current work and the next classification band
     (see `classificationBands` in the rubric).
   - Concrete, in-the-text habits — read the actual `essay` text, not just the
     feedback. Quote real sentences when giving advice.
3. **Learn from the exemplars — this is how you coach toward the BEST answer.**
   Read the model answers and first-class exemplars closely. Identify the
   specific *moves* that make them excellent (thesis-led openings, authority
   woven into every point, evaluation over description, defended conclusions).
   Then compare, concretely: what does the exemplar do on a given point that the
   user's essay does not? That delta is the most valuable coaching you can give.
   Record it in `exemplarInsights[]` and fold the transferable moves into
   `styleGuide[]`. When a feedback theme the user keeps getting flagged on is
   *also* something the exemplars lean on heavily, that is their #1 priority.
4. **Update `data/knowledge.json`** (via the app's `POST /api/knowledge`, or just
   edit the file). Keep the schema:
   - `profile.summary` — a 2-3 sentence honest picture of where they are.
   - `profile.currentClassification` / `targetClassification`.
   - `weaknesses[]` — `{ point, advice, evidence:[assignmentId], frequency, trend }`.
     Rank by impact on grade. `advice` must be specific and actionable.
   - `strengths[]` — `{ point, evidence }` — protect these; don't let them regress.
   - `styleGuide[]` — a growing list of PERSONALISED writing rules for this user,
     e.g. "Open every essay with a one-sentence thesis that answers the question."
     These are the crown jewels — they should get better and more specific over time.
   - `criteriaInsights[]` — narrative on each rubric criterion.
   - `exemplarInsights[]` — `{ point, advice, evidence:[exemplarId] }` — the moves
     top answers make that the user should adopt, learned from `data/exemplars/`.
   - `goals[]` — `{ goal, status, linkedWeakness }` — 1-3 active focuses.
   - `changelog[]` — append `{ date, note }` describing what you learned THIS
     session. Never delete old entries; this is the memory of the memory.
   - Increment `sessionsCount`.
5. **Tell the user what changed** — the single highest-leverage thing to work on
   next, grounded in evidence from their actual marks.

## When the user gives you a NEW draft to improve (before submission)

Read `data/knowledge.json` FIRST, then critique the draft *through the lens of
their known weaknesses and style guide*. This is where the system pays off: you
already know this student. Point to specific past feedback ("your Contract essay
lost marks here for the same reason") and apply their personalised rules. Where a
relevant exemplar exists in `data/exemplars/`, hold the draft up against it: show
exactly what the model answer does on a point that the draft doesn't yet, and
rewrite a sentence or two to demonstrate the top-band move.

## Principles

- **Be honest, be specific, cite evidence.** Vague praise doesn't raise grades.
  Every claim should trace to a real assignment id or a quoted sentence.
- **Build on the brain, don't reset it.** Each session should visibly extend
  prior learning. If you contradict a past insight, note why in the changelog.
- **The style guide is the product.** The clearest sign the system is working is
  that `styleGuide[]` grows sharper and the user's grades climb.
- Keep `data/knowledge.json` valid JSON matching the schema in `lib/store.js`
  (`emptyKnowledge()`).

## Running the app

```
node server.js      # then open http://localhost:4321
```

No dependencies, no build. Data is plain JSON under `data/` — safe to grep,
diff, and commit.
