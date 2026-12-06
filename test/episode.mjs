#!/usr/bin/env node
/* End-to-end test of the episode instrument through its real API, in a real browser.
   Needs: node serve.mjs on :8901, and Edge (or Chrome) with --remote-debugging-port=9333.
   node test/episode.mjs                                                              */
const DEBUG = "http://127.0.0.1:9333";
const URL_ = process.argv[2] || "http://localhost:8901/";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const openPage = async (url) => {
  const r = await fetch(`${DEBUG}/json/new?${encodeURIComponent(url)}`, { method: "PUT" });
  if (!r.ok) throw new Error(`new tab failed: ${r.status}`);
  return r.json();
};

class CDP {
  constructor(ws) {
    this.ws = new WebSocket(ws);
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    this.ws.addEventListener("message", (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const { res, rej } = this.pending.get(m.id);
        this.pending.delete(m.id);
        m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
      } else this.events.push(m);
    });
  }
  ready() {
    return new Promise((res, rej) => {
      this.ws.addEventListener("open", res, { once: true });
      this.ws.addEventListener("error", rej, { once: true });
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => this.pending.set(id, { res, rej }));
  }
  async eval(expression) {
    const r = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || "eval threw");
    return r.result.value;
  }
}

const results = [];
const test = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${detail ? "  (" + detail + ")" : ""}`);
};

const main = async () => {
  for (let i = 0; i < 40; i++) {
    try { const v = await fetch(`${DEBUG}/json/version`); if (v.ok) break; } catch {}
    await sleep(250);
  }
  const page = await openPage(URL_);
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.ready();
  await cdp.send("Runtime.enable");
  await cdp.send("Log.enable");

  for (let i = 0; i < 60; i++) {
    if (await cdp.eval("!!window.aeroep").catch(() => false)) break;
    await sleep(250);
  }

  const api = await cdp.eval("Object.keys(window.aeroep).sort().join(',')");
  test("api surface", api.includes("exportJSON") && api.includes("finishRun"), api);

  // --- recorder: build a real episode
  const recorded = await cdp.eval(`(async () => {
    const A = window.aeroep;
    const ep = A.newEpisode({
      procedureName: "Engine bleed valve actuator removal",
      taskId: "WO-8841",
      sourceManual: "AMM 36-11-00 / task card",
      manualRevision: "Rev 42, 2026-03",
      system: "Bleed air, LH",
      risk: "safety-critical",
      recorderName: "D.S.",
      recorderRole: "avionics technician",
      yearsOnType: 6,
    });
    const s1 = A.addStep(ep);
    Object.assign(s1, {
      title: "Isolate bleed air and lock out",
      manualSays: "Close the bleed valve and install the lockout pin.",
      actualPractice: "The card does not say to verify zero pressure at the sense port first. Do that.",
      confidence: 5, gotcha: true,
    });
    const s2 = A.addStep(ep);
    Object.assign(s2, {
      title: "Remove the actuator mounting bolts",
      manualSays: "Remove the four mounting bolts in sequence.",
      actualPractice: "Rear bolt is a stud, not a bolt — the card is wrong for this build.",
      confidence: 4,
    });
    const s3 = A.addStep(ep);
    Object.assign(s3, {
      title: "Torque to specification",
      manualSays: "Torque per AMM table, value stated in task card.",
      actualPractice: "",
      confidence: 2,
    });
    const json = await A.exportJSON();
    return { json, stepCount: ep.steps.length, hash: ep.integrity.hash };
  })()`);
  test("episode exported", !!recorded.json, `${recorded.stepCount} steps`);

  const parsed = JSON.parse(recorded.json);
  test("schema", parsed.schema === "aerolearn.episode/1", parsed.schema);
  test("signature present", /^[a-f0-9]{64}$/.test(parsed.integrity.hash), parsed.integrity.hash.slice(0, 12) + "…");
  test("provenance kept", parsed.procedure.manualRevision === "Rev 42, 2026-03" && parsed.recorder.yearsOnType === 6);

  const verified = await cdp.eval(`(async () => { const A = window.aeroep; const ep = JSON.parse(${JSON.stringify(recorded.json)}); return A.verify(ep); })()`);
  test("signature verifies", verified.ok === true);

  const tampered = await cdp.eval(`(async () => {
    const A = window.aeroep; const ep = JSON.parse(${JSON.stringify(recorded.json)});
    ep.steps[0].actualPractice = "tampered text";
    return A.verify(ep);
  })()`);
  test("tampering detected", tampered.ok === false, tampered.reason);

  // --- follower: import and run it with no knowledge of the task
  const run = await cdp.eval(`(async () => {
    const A = window.aeroep;
    const v = await A.importJSON(${JSON.stringify(recorded.json)});
    const ep = A.state().episode;
    A.startRun(ep, { name: "F.T.", role: "junior technician", priorExperience: false });
    A.answer(ep.steps[0].id, { outcome: "done", clarity: 5, differed: false, note: "pressure check made sense", seconds: 84 });
    A.answer(ep.steps[1].id, { outcome: "blocked", clarity: 2, differed: true, note: "card says bolt; I only had a stud — needed a socket size", seconds: 176 });
    A.answer(ep.steps[2].id, { outcome: "skipped", clarity: 1, differed: false, note: "no torque value anywhere in the episode", seconds: 41 });
    const report = await A.finishRun();
    return { report, hashOk: v.ok };
  })()`);

  const r = run.report;
  test("import verified", run.hashOk === true);
  test("not completed", r.completed === false);
  test("blocked counted", r.totals.blocked === 1, JSON.stringify(r.totals));
  test("discrepancies logged", r.discrepancies.length >= 3, r.discrepancies.map((d) => d.kind).join(","));
  test("practice delta found", r.practiceDelta.divergentSteps === 2, `${r.practiceDelta.divergentSteps}/${r.practiceDelta.totalSteps}`);
  test("gotchas counted", r.practiceDelta.gotchas === 1);
  test("report has episode hash", r.episodeHash === parsed.integrity.hash);
  test("report signed", /^[a-f0-9]{64}$/.test(r.integrity?.hash || ""));

  const reportJson = await cdp.eval("window.aeroep.reportJSON()");
  test("report serializes", !!JSON.parse(reportJson).totals);

  // --- the measured claim: the recorder's own uncertainty predicts where the follower fails
  const claim = await cdp.eval(`(() => {
    const R = window.aeroep.state().report;
    const low = R.steps.filter(s => s.recorderConfidence <= 2);
    return {
      lowConfidenceSteps: low.length,
      aligned: low.every(s => s.clarity != null && s.clarity <= 2),
      blockedStep: R.steps.find(s => s.outcome === "blocked"),
    };
  })()`);
  test("low-confidence steps align with follower trouble", claim.lowConfidenceSteps > 0 && claim.aligned, String(claim.lowConfidenceSteps));
  test("blocked step carries a usable note", !!claim.blockedStep?.note, claim.blockedStep ? `${claim.blockedStep.note.length} chars` : "none");
  // The sharper finding: the recorder was confident (4/5) and the follower still failed,
  // because the manual is wrong. Confidence does not protect a follower when the document is.
  test("blocked step had a documented manual-vs-practice divergence", claim.blockedStep?.differed === true,
    claim.blockedStep ? `recorderConfidence=${claim.blockedStep.recorderConfidence}, differed=${claim.blockedStep.differed}` : "none");

  const errors = cdp.events
    .filter((e) => e.method === "Log.entryAdded" && e.params.entry.level === "error")
    .map((e) => e.params.entry.text)
    .slice(0, 5);
  test("no console errors", errors.length === 0, errors.join(" | "));

  const failed = results.filter((x) => !x.ok).length;
  console.log(`\n${failed === 0 ? "PASS" : "FAIL"}  ${results.length - failed}/${results.length}`);
  process.exit(failed === 0 ? 0 : 1);
};

main().catch((e) => { console.error("FAIL", e.message); process.exit(1); });
