# UNI Marks — a system that learns how you get marked

A personal tool that ingests your marked university work — grades, tutor
feedback, rubrics, and the essays themselves — and **learns what drives your
marks so it can help you write better.** The more you put in, the sharper it gets.

There's no external AI service and no API key. The intelligence layer is **you
running Claude Code in your terminal**: each session, Claude reads your
accumulated work, updates a growing "brain" of insights (`data/knowledge.json`),
and coaches you. The web app is your dashboard onto all of it.

```
┌─ your marked work ──────► data/assignments/*.json  (grade, feedback, rubric, essay)
├─ what "excellent" is ──► data/exemplars/*.json     (model answers, first-class
│                                                     exemplars, marking schemes)
│
├─ Claude Code studies both ──► data/knowledge.json  (the "brain": strengths,
│   (each terminal session)                           weaknesses, your style rules,
│                                                      what top answers do)
│
└─ web dashboard ──► trends, weakest criteria, feedback themes, the gap to a
                     top answer, and your personalised coaching
```

It learns from **two sides**: your own marks and feedback (where you lose marks),
and a library of **model answers and top exemplars** (what winning answers do).
The most valuable coaching comes from the gap between them.

## Quick start

```bash
node server.js
# open http://localhost:4321
```

That's it — Node 18+ only, zero dependencies, nothing to install.

You'll see an **EXAMPLE** assignment already loaded so the dashboard isn't
blank. Delete it once you've added your own (it's marked `"example": true`).

## Adding your work

**Option A — the web form:** open the app, go to **+ Add work**, paste your
mark, the full tutor feedback, your essay text, and the rubric scores.

**Option B — the terminal:**
```bash
node scripts/add-assignment.js
```

**Option C — just drop a file** into `data/assignments/` following the shape of
the example. This is the most powerful: paste your *entire* essay into the
`essay` field so Claude can read your real writing.

The richer each record (real feedback + real essay text + rubric scores), the
more the system can learn.

## Adding model answers & exemplars (aim points)

Open the **Model answers** tab and add anything that shows what excellent looks
like — a lecturer's model answer, a first-class essay, a marking scheme, a past
paper. Paste the full text and, if you like, a note on *why* it's good. Or drop a
JSON file into `data/exemplars/` following the shape of the seeded example.

The dashboard then shows **"the gap to a top answer"**: themes that strong
answers lean on *and* your feedback keeps flagging — your highest-leverage focus.
In a session, Claude reads these exemplars and coaches you toward the specific
moves that lift an answer into the top band.

## Making it learn (the important part)

In your terminal, in this folder, run Claude Code and say:

> **"Study my marks and update the brain."**

Claude will read every assignment, find the patterns holding your grades back,
and write them into `data/knowledge.json`. Refresh the **Coaching** tab to see:

- an honest profile of where you are and your target,
- ranked **weaknesses** with specific, actionable fixes,
- **strengths** to protect,
- a **personalised style guide** — writing rules tuned to *you*,
- a **learning log** so you can see it getting smarter over time.

## Marking your drafts (like your professor)

Go to the **Mark my draft** tab, paste or drop a draft, and save it. Then either:

- **Hit ✦ Mark now** — the app runs your local Claude Code CLI (`claude`, logged
  in) to mark it automatically in under a minute; or
- **Open a terminal** in this folder, run `claude`, and say *"mark my draft"*.

Either way you get a grade and band, per-criterion scores, detailed feedback in
your professor's voice, and in-line comments pinpointed to your sentences — then
**download a marked-up `.docx`** with real Word comments anchored to each spot,
exactly like the Grademark reports your marks come back in. Marking is a coaching
prediction calibrated to how you're actually marked — not an official grade.

Before you submit a new essay, run a session and say:

> **"Here's my draft — critique it using what you know about my marking."**

Because the brain remembers your recurring feedback, Claude coaches you as
someone who already knows how you write and where you lose marks.

The full protocol Claude follows lives in [`CLAUDE.md`](./CLAUDE.md).

## What's under the hood

| Path | What it is |
|------|------------|
| `server.js` | Zero-dependency local web server (Node built-ins only). |
| `lib/store.js` | Reads/writes the JSON data and the brain. |
| `lib/analysis.js` | Deterministic engine: grade trends, per-criterion averages, feedback-theme mining, word-count correlation. |
| `public/` | The dashboard (vanilla HTML/CSS/JS, inline SVG charts). |
| `data/assignments/` | Your marked work, one JSON per piece. |
| `data/exemplars/` | Model answers, first-class exemplars, marking schemes — what to aim at. |
| `data/rubrics/` | Marking criteria templates. |
| `data/knowledge.json` | The brain — Claude's accumulated understanding of you. |
| `scripts/add-assignment.js` | Interactive CLI to add a piece. |
| `CLAUDE.md` | The session protocol that makes the system learn. |

## Your data stays yours

Everything is plain JSON/text files on your machine. Nothing is uploaded. It's
all safe to `git diff` and commit, so your progress — and the brain's growth —
is version-controlled.
