# PROCEDURE EPISODE

**A knowledge-capture instrument.** One technician records how a task is *actually* done.
Then someone who has never done it tries to complete it from that record alone.
The difference between the two runs is the deliverable.

No accounts. No server. No analytics. Two self-contained JSON files and a hash.

---

## Why this exists

Every institution has a document that describes the work, and a person who knows how the work is
really done. When that person leaves, the document survives and the knowledge does not. The gap
is not written down anywhere — which is why nobody can measure it, budget it, or fix it.

This tool makes the gap **legible**:

- the recorder writes down **what the manual says** and **what they actually do**, side by side;
- the recorder rates their own **confidence** per step and flags **gotchas**;
- a naive follower runs the episode and reports where they were **blocked, unclear, or did it
  differently**;
- the report shows the two columns together, plus where the follower failed.

The interesting result is not "the follower succeeded". It is the correlation: *where the recorder
was unsure, the follower got stuck* — or, worse, *where the recorder was confident, the follower
still failed, because the manual is wrong there.*

## The two roles

| Recorder | Follower |
|---|---|
| Has done the task for years | Has never done it |
| Fills the episode: steps, manual text, real practice, confidence, gotchas, photos, voice | Imports the `.episode.json` and works only from it |
| Exports and signs the file | Logs outcome, clarity, differences, and what was missing |
| — | Exports a signed report |

## Two-week protocol

This is the part that makes it research instead of a demo. Do it exactly once before changing
the tool.

**Week 1 — record (45 min)**
1. Pick **one** task that a new hire is expected to do unsupervised, and that has a written card.
2. Sit with the technician. Open the tool → *Start a recording session*. Cite the manual and its
   revision — provenance matters more than prose.
3. For each step: paste/paraphrase the card text, then write what they actually do. Ask directly:
   *"What does the card leave out?"* Rate confidence 1–5 honestly. Photo anything that is easier
   to show than to say.
4. Export the `.episode.json`. Note the signature hash in your log.

**Week 2 — follow (45 min + 30 min write-up)**
5. Recruit **one** person who has never done the task. Do not brief them. Do not let them read
   the manual.
6. They run the episode. Every time they stall, they press **Blocked** and write what they needed.
7. Export the report.

**The claim under test, stated falsifiably**

> A naïve follower can complete the task from the episode alone, and the recorder agrees the steps
> are how the work is done.

- **Completes, no blocks** → the mechanism works; the episode is the deliverable.
- **Blocks where the recorder was unsure** → the tool located a real gap. Fix the episode, run a
  second follower, show the delta.
- **Blocks where the recorder was confident** → the *manual* is wrong at that step. That is the
  most valuable finding the instrument can produce, and it is exactly the knowledge that walks out
  the door.

If a second follower fails on the same step, you have evidence about the *document*, not just one
person's confusion. That is the argument that opens doors.

## Files

| Path | What |
|---|---|
| `index.html`, `style.css`, `app.js` | the whole app (no build step, no dependencies) |
| `serve.mjs` | tiny static server for local use |
| `sample.episode.json` | **placeholder** episode, every step prefixed `SAMPLE` — import it to see the flow |
| `test/episode.mjs` | headless browser test: 20 assertions over the real API |

## Run it

```bash
node serve.mjs          # http://localhost:8901
node test/episode.mjs   # needs Edge/Chrome with --remote-debugging-port=9333
```

Static hosting works too (GitHub Pages): all paths are relative and nothing is fetched at runtime.

## The files

`.episode.json` and `.report.json` are plain JSON, small enough to email, containing photos and
voice notes as data URLs.

Both are **SHA-256 signed** over their content. On import the app recomputes the hash:

- *signature verified* — the file has not been edited since it was signed;
- *signature check failed* — someone changed it afterwards, and you should not trust the content.

This proves **integrity, not correctness**. A signed file can still be wrong. That is what the
follower run is for.

## Limits (deliberate)

- Photos and voice notes only. No video capture — the browser can do it, but review cost explodes.
- One follower per report. Cross-follower aggregation (n=5, same procedure) is the obvious next
  step and is not built.
- Branches are in the data model but there is no branch editor yet.
- No accounts, no cloud, no telemetry. Files travel by export, on purpose: this data is
  site-sensitive and should not be on someone else's server by default.

## Safety and honesty

This is a **recording tool, not an approved procedure**. Nothing here is validated by a
manufacturer, an operator, or a regulator.

- `sample.episode.json` is illustrative only. Never use its content as an instruction.
- Do not use episodes for actual aircraft or life-critical work without the approvals your
  organisation requires.
- The hash proves the file was not edited. It says nothing about whether the step is correct.

MIT © David Sitthideth
