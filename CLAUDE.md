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

## When the user drops a file to ingest

- `.docx`, `.txt`, `.md` are extracted mechanically (drop zone in the app, the
  `data/inbox/` watcher, or `npm run ingest`). They land as drafts with
  `needsReview:true` — open them and fill in grade, feedback and rubric.
- **PDFs and anything with feedback baked in** (Turnitin / Grademark reports,
  scanned marksheets): the mechanical extractor cannot parse these. YOU read the
  file directly with your tools and structure it appropriately — separate the
  essay text, the tutor's general feedback, the in-line comments, and the grade
  into the assignment schema. This is the intelligent ingestion the user is
  paying for; do not push a PDF through the dumb extractor.

## When the user says "mark my draft" / "mark my work"

The system supports multiple marking schemes and picks the format automatically:
- **Law essay** (`format:"grademark"`, /100) — classification + per-criterion +
  general feedback in the marker's voice + `topFix`.
- **LawBridge skills / attendance note** (`format:"lawbridge"`, /25) — five named
  dimensions each /5 (`dimensions[]` with `why` + `howToStrengthen`),
  `markLabel` ("Mark N · label"), `overallDiagnosis`, `whatYouDidWell[]`,
  `prioritiesToImprove[]` (severity: Critical Revision / Important Improvement /
  Refinement), `nextAction`, and STRENGTH/SUGGESTION `inlineComments`.
The `.docx` download renders the format that matches the `markResult.format`.

The system should mark like the user's own professors. Do this:

1. Read `data/knowledge.json` — especially `markingProfile` (priorities, voice,
   red lines, calibration) — and the rubric it names (`data/rubrics/…`).
2. Read the draft (a record with `type:"draft"` / `awaitingMark:true`, or one the
   user just pasted). Read the FULL text.
3. Produce an honest, calibrated mark:
   - a mark out of 100 and the classification band,
   - per-criterion scores against the rubric, each with a one-line reason,
   - **general feedback written in the professor's voice** (see
     `markingProfile.voice`) — encouraging but firm, affirm what's earned then
     name the fix without softening. Make it detailed (several sentences).
   - **in-line comments pinpointed to the text**: each MUST include `quote` — the
     exact substring from the draft it refers to — plus a `ref` label
     (`Comment 1`, …) and the `note`. Quote real sentences; this is what lets the
     system anchor a Word comment to that spot, exactly like the user's Grademark
     reports. Aim for 5-15 in-line comments across the draft.
   - the single **highest-leverage fix** (`topFix`).
   Calibrate against `markingProfile.calibration` (e.g. the BL1105 anchor at 78):
   don't inflate. Apply the red lines (OSCOLA, description-without-evaluation,
   presentation) exactly as the real marker did.
4. Write it back as `markResult` on the record via `POST /api/assignments`
   (include the draft's `id`, set `awaitingMark:false`), shaped as:
   `{ markedBy, date, mark, outOf:100, classification, criteria:[{name,score,outOf,comment}], general, inlineComments:[{ref,quote,note}], topFix }`.
   Then tell the user the mark and the one thing to change.
5. The user can then **download the marked-up `.docx`** from the app (or hit
   `GET /api/assignments/<id>/marked.docx`): their draft with real Word comments
   anchored to each `quote`, and the detailed feedback report at the bottom —
   the same format their marks come back in.

Marking is a prediction to coach with, not an official grade — say so.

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
