/* PROCEDURE EPISODE — knowledge capture instrument.
   Two roles, one file: a technician records how the work is actually done;
   a naive follower tries to do it from that record alone. The delta is the point.

   No network, no tracking, no backend. Episodes and reports are self-contained
   JSON files, hash-signed so a recipient can tell if they were edited. */

const SCHEMA_EPISODE = "aerolearn.episode/1";
const SCHEMA_REPORT = "aerolearn.report/1";
const MAX_PHOTO = 1200;
const AUDIO_MAX_MS = 30000;

const $ = (sel) => document.querySelector(sel);
const esc = (s) =>
  String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const nowISO = () => new Date().toISOString();
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : "id-" + Math.random().toString(36).slice(2));
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const hhmm = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "—");

const S = {
  view: "home",
  episode: null,
  hashOk: null,
  run: null,
  report: null,
  saved: [],
  pendingStepId: null,
  sample: false,
};

/* ---------- integrity ---------- */
async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function episodePayload(ep) {
  const { integrity, ...rest } = ep;
  return rest;
}

async function signEpisode(ep) {
  ep.integrity = { algorithm: "sha256", hash: await sha256(JSON.stringify(episodePayload(ep))) };
  return ep;
}

async function verifyEpisode(ep) {
  if (!ep || !ep.integrity || !ep.integrity.hash) return { ok: false, reason: "no signature" };
  const h = await sha256(JSON.stringify(episodePayload(ep)));
  return h === ep.integrity.hash ? { ok: true, hash: h } : { ok: false, reason: "content changed after signing" };
}

/* ---------- model ---------- */
function newEpisode(setup) {
  const step = (title) => ({
    id: uid(),
    title: title || "",
    manualSays: "",
    actualPractice: "",
    confidence: 3,
    gotcha: false,
    media: [],
    branches: [],
  });
  const ep = {
    schema: SCHEMA_EPISODE,
    id: uid(),
    createdAt: nowISO(),
    procedure: {
      name: setup?.procedureName || "",
      taskId: setup?.taskId || "",
      sourceManual: setup?.sourceManual || "",
      manualRevision: setup?.manualRevision || "",
      system: setup?.system || "",
      risk: setup?.risk || "standard",
    },
    recorder: {
      name: setup?.recorderName || "",
      role: setup?.recorderRole || "",
      yearsOnType: setup?.yearsOnType ?? null,
      date: setup?.date || new Date().toISOString().slice(0, 10),
      location: setup?.location || "",
    },
    steps: [],
    notes: setup?.notes || "",
    integrity: null,
  };
  S.episode = ep;          // a newly created episode is the current one
  return ep;
}

const newStep = () => ({
  id: uid(),
  title: "",
  manualSays: "",
  actualPractice: "",
  confidence: 3,
  gotcha: false,
  media: [],
  branches: [],
});

function addStep(ep) {
  const s = newStep();
  ep.steps.push(s);
  return s;
}

function removeStep(ep, id) {
  ep.steps = ep.steps.filter((s) => s.id !== id);
}

function moveStep(ep, id, dir) {
  const i = ep.steps.findIndex((s) => s.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ep.steps.length) return;
  [ep.steps[i], ep.steps[j]] = [ep.steps[j], ep.steps[i]];
}

const stepById = (ep, id) => ep.steps.find((s) => s.id === id);

/* ---------- run ---------- */
function startRun(ep, follower) {
  S.episode = ep;          // the runner always renders from the episode it was given
  S.run = {
    episodeId: ep.id,
    follower: {
      name: follower?.name || "",
      role: follower?.role || "",
      priorExperience: !!follower?.priorExperience,
    },
    startedAt: nowISO(),
    index: 0,
    stepStart: performance.now(),
    answers: [],
  };
  return S.run;
}

function answer(stepId, data) {
  if (!S.run) throw new Error("no run in progress");
  const existing = S.run.answers.find((a) => a.stepId === stepId);
  const record = {
    stepId,
    outcome: data.outcome || "done",
    clarity: Number(data.clarity ?? 3),
    differed: !!data.differed,
    note: data.note || "",
    seconds: Math.max(1, Math.round(data.seconds ?? (performance.now() - S.run.stepStart) / 1000)),
  };
  if (existing) Object.assign(existing, record);
  else S.run.answers.push(record);
  S.run.stepStart = performance.now();
  return record;
}

function buildReport(ep, run) {
  const answers = run.answers;
  const byId = new Map(answers.map((a) => [a.stepId, a]));
  const rows = ep.steps.map((s) => ({
    stepId: s.id,
    title: s.title || "(untitled step)",
    outcome: byId.get(s.id)?.outcome || "not attempted",
    clarity: byId.get(s.id)?.clarity ?? null,
    seconds: byId.get(s.id)?.seconds ?? null,
    note: byId.get(s.id)?.note || "",
    differed: !!byId.get(s.id)?.differed,
    // Carried so the report can show whether recorder uncertainty predicts follower trouble.
    recorderConfidence: s.confidence,
    gotcha: s.gotcha,
  }));

  // Distinct facts, not exclusive outcomes: a blocked step can also be unclear AND
  // done differently. Collapsing them with else-if loses the signal we exist to measure.
  const discrepancies = [];
  for (const r of rows) {
    if (r.outcome === "blocked") discrepancies.push({ stepId: r.stepId, title: r.title, kind: "blocked", detail: r.note || "could not proceed from the episode alone" });
    if (r.outcome === "skipped") discrepancies.push({ stepId: r.stepId, title: r.title, kind: "skipped", detail: r.note || "skipped" });
    if (r.clarity != null && r.clarity <= 2) discrepancies.push({ stepId: r.stepId, title: r.title, kind: "unclear", detail: r.note || "low clarity" });
    if (r.differed) discrepancies.push({ stepId: r.stepId, title: r.title, kind: "differed", detail: r.note || "the follower did it differently" });
  }

  // The product's core measurement: where practice diverges from the document.
  const deltaRows = ep.steps
    .filter((s) => (s.actualPractice || "").trim().length > 0 || s.gotcha)
    .map((s) => ({ stepId: s.id, title: s.title || "(untitled step)", manualSays: s.manualSays, actualPractice: s.actualPractice, gotcha: s.gotcha }));

  const finished = nowISO();
  const clarityVals = rows.map((r) => r.clarity).filter((v) => v != null);
  const report = {
    schema: SCHEMA_REPORT,
    episodeId: ep.id,
    episodeHash: ep.integrity?.hash || null,
    procedure: ep.procedure,
    recorder: { name: ep.recorder.name, role: ep.recorder.role },
    follower: run.follower,
    startedAt: run.startedAt,
    finishedAt: finished,
    durationSeconds: Math.round((new Date(finished) - new Date(run.startedAt)) / 1000),
    steps: rows,
    totals: {
      steps: rows.length,
      done: rows.filter((r) => r.outcome === "done").length,
      skipped: rows.filter((r) => r.outcome === "skipped").length,
      blocked: rows.filter((r) => r.outcome === "blocked").length,
      clarityAvg: clarityVals.length ? Math.round((clarityVals.reduce((a, b) => a + b, 0) / clarityVals.length) * 10) / 10 : null,
      stuckSeconds: rows.reduce((a, r) => a + (r.outcome === "blocked" ? r.seconds || 0 : 0), 0),
    },
    discrepancies,
    practiceDelta: {
      divergentSteps: deltaRows.length,
      totalSteps: ep.steps.length,
      gotchas: ep.steps.filter((s) => s.gotcha).length,
      rows: deltaRows,
    },
    completed: rows.every((r) => r.outcome !== "blocked" && r.outcome !== "not attempted"),
    integrity: null,
  };
  return report;
}

async function finishRun() {
  if (!S.run) throw new Error("no run in progress");
  const report = buildReport(S.episode, S.run);
  report.integrity = { algorithm: "sha256", hash: await sha256(JSON.stringify((({ integrity, ...rest }) => rest)(report))) };
  S.report = report;
  S.view = "report";
  render();
  return report;
}

/* ---------- media ---------- */
async function fileToPhoto(file) {
  const dataUrl = await new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = rej;
    r.readAsDataURL(file);
  });
  const img = await new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = dataUrl;
  });
  const scale = Math.min(1, MAX_PHOTO / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * scale);
  c.height = Math.round(img.height * scale);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return { id: uid(), kind: "photo", name: file.name || "photo", dataUrl: c.toDataURL("image/jpeg", 0.82) };
}

/* ---------- persistence (optional; export is the real transport) ---------- */
let _db = null;
function db() {
  if (_db) return _db;
  _db = new Promise((res, rej) => {
    const req = indexedDB.open("procedure-episode", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("docs", { keyPath: "key" });
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
  return _db;
}
async function put(key, value, type) {
  try {
    const d = await db();
    await new Promise((res, rej) => {
      const tx = d.transaction("docs", "readwrite");
      tx.objectStore("docs").put({ key, type, value, at: nowISO() });
      tx.oncomplete = res;
      tx.onerror = () => rej(tx.error);
    });
  } catch (e) { console.warn("persist failed", e); }
}
async function all(type) {
  try {
    const d = await db();
    const rows = await new Promise((res, rej) => {
      const tx = d.transaction("docs", "readonly");
      const rq = tx.objectStore("docs").getAll();
      rq.onsuccess = () => res(rq.result || []);
      rq.onerror = () => rej(rq.error);
    });
    return rows.filter((r) => r.type === type);
  } catch (e) { return []; }
}

/* ---------- export / import ---------- */
function download(name, text) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

const slug = (s) => (s || "episode").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "episode";

async function exportEpisodeJSON(ep = S.episode) {
  if (!ep) throw new Error("no episode");
  await signEpisode(ep);
  return JSON.stringify(ep, null, 2);
}

async function importEpisodeJSON(text) {
  const ep = JSON.parse(text);
  if (ep.schema !== SCHEMA_EPISODE) throw new Error("not an episode file (schema " + ep.schema + ")");
  const v = await verifyEpisode(ep);
  S.episode = ep;
  S.hashOk = v;
  S.sample = ep.steps.some((s) => /^sample/i.test(s.title || ""));
  S.view = "runner-brief";
  render();
  return v;
}

/* ---------- rendering ---------- */
function topMeta() {
  const bits = [];
  if (S.episode) bits.push(`EPISODE ${esc(S.episode.procedure.name || "(untitled)")}`);
  if (S.hashOk) bits.push(S.hashOk.ok ? "SIGNATURE OK" : "SIGNATURE BAD");
  if (S.run) bits.push(`${S.run.answers.length}/${S.episode.steps.length} ANSWERED`);
  $("#top-meta").textContent = bits.join("\n");
}

function render() {
  const v = $("#view");
  const views = {
    home: renderHome,
    setup: renderSetup,
    editor: renderEditor,
    "runner-brief": renderRunnerBrief,
    runner: renderRunner,
    report: renderReport,
  };
  v.innerHTML = (views[S.view] || renderHome)();
  topMeta();
  if (S.view === "runner") tickTimer();
  if (S.view === "editor") bindEditorMedia();
}

function renderHome() {
  const saved = S.saved || [];
  return `
    <h2>Capture how the work is actually done.</h2>
    <p class="lede">A technician records one real task — what the manual says, what they actually do,
      and where they are unsure. Then someone who has never done it tries to complete it from that
      record alone. The difference between the two runs is the deliverable.</p>

    <div class="card">
      <h3 style="margin-top:0">Record an episode</h3>
      <p class="small muted">Recorder role. Needs the procedure name, the source manual and revision, and the technician.</p>
      <div class="actions"><button class="primary" data-action="go-setup">Start a recording session</button></div>
    </div>

    <div class="card">
      <h3 style="margin-top:0">Run an episode</h3>
      <p class="small muted">Follower role. Import the <span class="mono">.episode.json</span> a technician sent you. Do not read it before you start.</p>
      <div class="actions">
        <button data-action="pick-episode">Import episode file</button>
        <input type="file" id="episode-file" accept=".json,application/json" class="hidden" />
      </div>
    </div>

    ${saved.length ? `<div class="card"><h3 style="margin-top:0">On this machine</h3>
      <table><thead><tr><th>Procedure</th><th>Steps</th><th>Saved</th><th></th></tr></thead><tbody>
      ${saved.map((r) => `<tr><td>${esc(r.value.procedure?.name || "(untitled)")}</td>
        <td class="num">${r.value.steps?.length ?? 0}</td>
        <td class="num">${esc(hhmm(r.at))}</td>
        <td><button class="ghost" data-action="open-saved" data-key="${esc(r.key)}">Open</button></td></tr>`).join("")}
      </tbody></table></div>` : ""}

    <p class="small muted">Files are signed with SHA-256. If a file was edited after signing, the import screen says so.</p>`;
}

function renderSetup() {
  return `
    <h2>Recording setup</h2>
    <p class="lede">Fill this in as the technician would. It becomes the provenance header of the episode.</p>
    <form id="setup-form">
      <div class="card">
        <h3 style="margin-top:0">Procedure</h3>
        <div class="row">
          <label class="field"><span>Procedure name</span><input id="f-procedure" type="text" required placeholder="e.g. Engine bleed valve actuator removal" /></label>
          <label class="field"><span>Task / work order no.</span><input id="f-task" type="text" placeholder="optional" /></label>
        </div>
        <div class="row" style="margin-top:12px">
          <label class="field"><span>Source manual</span><input id="f-manual" type="text" placeholder="AMM / task card / SOP title" /></label>
          <label class="field"><span>Manual revision</span><input id="f-rev" type="text" placeholder="e.g. Rev 42, 2026-03" /></label>
        </div>
        <div class="row" style="margin-top:12px">
          <label class="field"><span>System / aircraft</span><input id="f-system" type="text" placeholder="optional" /></label>
          <label class="field"><span>Risk class</span>
            <select id="f-risk">
              <option value="standard">Standard</option>
              <option value="safety-critical">Safety-critical</option>
              <option value="life-critical">Life-critical</option>
            </select>
          </label>
        </div>
      </div>

      <div class="card">
        <h3 style="margin-top:0">Recorder</h3>
        <div class="row">
          <label class="field"><span>Name or initials</span><input id="f-name" type="text" required placeholder="who is recording" /></label>
          <label class="field"><span>Role</span><input id="f-role" type="text" placeholder="e.g. avionics technician" /></label>
        </div>
        <div class="row" style="margin-top:12px">
          <label class="field"><span>Years on this type</span><input id="f-years" type="number" min="0" max="60" step="0.5" /></label>
          <label class="field"><span>Date</span><input id="f-date" type="date" /></label>
        </div>
        <div class="row" style="margin-top:12px">
          <label class="field"><span>Location</span><input id="f-location" type="text" placeholder="optional" /></label>
        </div>
      </div>

      <div class="actions">
        <button class="primary" type="submit">Begin</button>
        <button type="button" data-action="go-home">Cancel</button>
      </div>
    </form>`;
}

function renderEditor() {
  const ep = S.episode;
  const risky = ep.procedure.risk !== "standard";
  return `
    <h2>${esc(ep.procedure.name || "Untitled procedure")}</h2>
    <p class="lede">${esc(ep.procedure.sourceManual || "no manual cited")}${ep.procedure.manualRevision ? " · " + esc(ep.procedure.manualRevision) : ""}
      · ${esc(ep.recorder.name || "unattributed")}${ep.recorder.role ? ", " + esc(ep.recorder.role) : ""}</p>

    ${risky ? `<div class="banner wound"><b>${esc(ep.procedure.risk)}</b> — this record is a knowledge-capture artifact, not an approved maintenance instruction. Verify against the current manual before use.</div>` : ""}
    ${S.sample ? `<div class="banner"><b>SAMPLE CONTENT</b> — steps beginning with “SAMPLE” are placeholders, not procedures. Replace them with your own.</div>` : ""}

    <div id="steps">
      ${ep.steps.length === 0 ? `<div class="card muted">No steps yet. Add the first one.</div>` : ""}
      ${ep.steps.map((s, i) => stepCard(s, i, ep.steps.length)).join("")}
    </div>

    <div class="actions">
      <button class="primary" data-action="add-step">Add step</button>
      <button data-action="export-episode">Export episode file</button>
      <button data-action="save-episode" class="ghost">Save on this machine</button>
      <button data-action="go-home" class="ghost">Done</button>
    </div>

    <input type="file" id="photo-input" accept="image/*" capture="environment" class="hidden" />
    <p class="small muted" style="margin-top:18px">Each step can hold a photo, a voice note, a confidence rating and a “gotcha”.
      The two columns on the right are the product: <b>what the manual says</b> versus <b>what you actually do</b>.</p>`;
}

function stepCard(s, i, total) {
  const conf = [1, 2, 3, 4, 5]
    .map((n) => `<button data-action="set-conf" data-step="${s.id}" data-value="${n}" class="${s.confidence === n ? "on" : ""}">${n}</button>`)
    .join("");
  return `
  <div class="step" data-step-id="${s.id}">
    <div class="step-head">
      <span class="idx">${String(i + 1).padStart(2, "0")}</span>
      <input class="title" type="text" data-step="${s.id}" data-field="title" value="${esc(s.title)}" placeholder="Step title — what has to happen" />
      ${s.gotcha ? `<span class="tag wound">GOTCHA</span>` : ""}
      <button class="ghost" data-action="move-up" data-step="${s.id}" ${i === 0 ? "disabled" : ""}>↑</button>
      <button class="ghost" data-action="move-down" data-step="${s.id}" ${i === total - 1 ? "disabled" : ""}>↓</button>
      <button class="ghost danger" data-action="del-step" data-step="${s.id}">✕</button>
    </div>
    <div class="step-body">
      <div class="pair">
        <label class="field"><span>What the manual says</span>
          <textarea data-step="${s.id}" data-field="manualSays" placeholder="Quote or paraphrase the task card.">${esc(s.manualSays)}</textarea></label>
        <label class="field"><span>What you actually do</span>
          <textarea data-step="${s.id}" data-field="actualPractice" placeholder="The omitted step, the trick, the thing that bites people.">${esc(s.actualPractice)}</textarea></label>
      </div>
      <div class="row" style="align-items:flex-end">
        <div>
          <span class="mono small muted">Confidence</span>
          <div class="choices">${conf}</div>
        </div>
        <div>
          <span class="mono small muted">Flags</span>
          <div class="choices">
            <button data-action="toggle-gotcha" data-step="${s.id}" class="${s.gotcha ? "on" : ""}">Gotcha</button>
            <button data-action="attach-photo" data-step="${s.id}">Add photo</button>
            ${window.MediaRecorder ? `<button data-action="record-audio" data-step="${s.id}">Voice note</button>` : ""}
          </div>
        </div>
      </div>
      ${s.media.length ? `<div class="media">${s.media.map((m) => mediaThumb(m)).join("")}</div>` : ""}
      ${s.branches.length ? `<div class="small muted">Branches: ${s.branches.map((b) => esc(b.condition)).join(" · ")}</div>` : ""}
    </div>
  </div>`;
}

function mediaThumb(m) {
  if (m.kind === "photo")
    return `<div class="thumb"><img src="${m.dataUrl}" alt="${esc(m.name)}" /><button data-action="del-media" data-media="${m.id}" title="remove">✕</button></div>`;
  return `<div class="thumb"><audio controls src="${m.dataUrl}"></audio><button data-action="del-media" data-media="${m.id}" title="remove">✕</button></div>`;
}

function renderRunnerBrief() {
  const ep = S.episode;
  const v = S.hashOk || { ok: false, reason: "not checked" };
  return `
    <h2>Before you start</h2>
    ${v.ok
      ? `<div class="banner ok">Signature verified — this file has not been edited since the technician signed it.</div>`
      : `<div class="banner wound">Signature check failed: ${esc(v.reason)}. Treat the contents as unverified.</div>`}
    ${S.sample ? `<div class="banner"><b>SAMPLE CONTENT</b> — this file uses placeholder steps. Use a real episode for a real test.</div>` : ""}

    <div class="card">
      <h3 style="margin-top:0">${esc(ep.procedure.name || "Untitled procedure")}</h3>
      <p class="small muted" style="margin:0">
        ${esc(ep.procedure.sourceManual || "no manual cited")}${ep.procedure.manualRevision ? " · " + esc(ep.procedure.manualRevision) : ""}<br />
        Recorded by ${esc(ep.recorder.name || "unknown")}${ep.recorder.role ? ", " + esc(ep.recorder.role) : ""} · ${esc(ep.recorder.date || "")}<br />
        ${ep.steps.length} steps · ${ep.integrity?.hash ? "hash " + esc(ep.integrity.hash.slice(0, 16)) + "…" : "unsigned"}
      </p>
    </div>

    <div class="card">
      <h3 style="margin-top:0">Follower</h3>
      <div class="row">
        <label class="field"><span>Name or initials</span><input id="r-name" type="text" placeholder="who is following" /></label>
        <label class="field"><span>Role</span><input id="r-role" type="text" placeholder="optional" /></label>
        <label class="field"><span>Have you done this task before?</span>
          <select id="r-prior"><option value="no">No</option><option value="yes">Yes</option></select></label>
      </div>
      <p class="small muted">Work only from this episode. If a step is impossible to follow, mark it <b>Blocked</b> and say what you needed.</p>
      <div class="actions">
        <button class="primary" data-action="start-run">Begin — start the clock</button>
        <button data-action="go-home" class="ghost">Cancel</button>
      </div>
    </div>`;
}

function renderRunner() {
  const ep = S.episode;
  const run = S.run;
  const i = run.index;
  const s = ep.steps[i];
  const answered = run.answers.find((a) => a.stepId === s.id);
  const pct = Math.round((i / ep.steps.length) * 100);

  return `
    <div class="runner-top">
      <div>
        <span class="mono small muted">STEP ${i + 1} OF ${ep.steps.length}</span>
        <h2 style="margin:4px 0 0">${esc(s.title || "(untitled step)")}</h2>
      </div>
      <div class="timer" id="timer">0:00</div>
    </div>
    <div class="progress"><i style="width:${pct}%"></i></div>

    <div class="card brief">
      ${s.manualSays ? `<div class="quote"><span class="mono small muted">THE MANUAL SAYS</span><br />${esc(s.manualSays)}</div>` : `<p class="muted small">No manual text recorded for this step.</p>`}
      ${s.actualPractice ? `<div class="quote practice"><span class="mono small muted">HOW IT IS ACTUALLY DONE</span><br />${esc(s.actualPractice)}</div>` : ""}
      ${s.media.length ? `<div class="media">${s.media.map((m) => mediaThumb(m)).join("")}</div>` : ""}
      ${s.gotcha ? `<p><span class="tag wound">GOTCHA</span> <span class="small muted">the recorder flagged this step as a trap.</span></p>` : ""}
    </div>

    <div class="card">
      <h3 style="margin-top:0">Did you complete it?</h3>
      <div class="choices" id="outcomes">
        <button data-outcome="done" class="${answered?.outcome === "done" ? "on" : ""}">Done</button>
        <button data-outcome="skipped" class="${answered?.outcome === "skipped" ? "on" : ""}">Skipped</button>
        <button data-outcome="blocked" class="${answered?.outcome === "blocked" ? "on" : ""}">Blocked</button>
      </div>

      <h3>How clear was this step?</h3>
      <div class="choices" id="clarity">
        ${[1, 2, 3, 4, 5].map((n) => `<button data-clarity="${n}" class="${answered?.clarity === n ? "on" : ""}">${n}</button>`).join("")}
        <span class="small muted" style="align-self:center">1 = had to guess · 5 = no doubt</span>
      </div>

      <h3>Did you do it differently from the recording?</h3>
      <div class="choices">
        <button data-differed="1" class="${answered?.differed ? "on" : ""}">Yes</button>
        <button data-differed="0" class="${answered && !answered.differed ? "on" : ""}">No</button>
      </div>
      <label class="field" style="margin-top:10px"><span>What was missing, wrong or unclear?</span>
        <textarea id="note" placeholder="Be specific: what did you need that the episode did not give you?">${esc(answered?.note || "")}</textarea></label>

      <div class="actions">
        <button class="primary" data-action="next-step">${i === ep.steps.length - 1 ? "Finish and build report" : "Next step"}</button>
      </div>
    </div>

    <p class="small muted">Do not skip ahead. The timer records how long this step actually took you.</p>`;
}

function renderReport() {
  const r = S.report;
  const ep = S.episode;
  return `
    <h2>Episode report</h2>
    <p class="lede">${esc(r.procedure.name || "Untitled procedure")} · followed by ${esc(r.follower.name || "anonymous")}
      ${r.follower.priorExperience ? "(had done it before)" : "(first time)"} · ${hhmm(r.startedAt)}</p>

    <div class="cards">
      <div class="stat"><div class="k">Completed</div><div class="v">${r.completed ? "YES" : "NO"}</div></div>
      <div class="stat"><div class="k">Steps done</div><div class="v">${r.totals.done}<small> / ${r.totals.steps}</small></div></div>
      <div class="stat"><div class="k">Blocked</div><div class="v">${r.totals.blocked}</div></div>
      <div class="stat"><div class="k">Clarity</div><div class="v">${r.totals.clarityAvg ?? "—"}<small> / 5</small></div></div>
      <div class="stat"><div class="k">Practice delta</div><div class="v">${r.practiceDelta.divergentSteps}<small> / ${r.practiceDelta.totalSteps} steps</small></div></div>
    </div>

    ${r.discrepancies.length
      ? `<div class="banner wound"><b>${r.discrepancies.length} discrepancy(s)</b> — this is the material the episode is missing.</div>`
      : `<div class="banner ok">No discrepancies logged. Run it again with a second follower before believing that.</div>`}

    <h3>Step by step</h3>
    <table>
      <thead><tr><th>#</th><th>Step</th><th>Outcome</th><th>Rec. conf.</th><th>Follower clarity</th><th>Time</th><th>Note</th></tr></thead>
      <tbody>
        ${r.steps.map((s, i) => `<tr class="${s.outcome === "blocked" ? "blocked" : ""}">
          <td class="num">${i + 1}</td><td>${esc(s.title)}</td>
          <td class="num">${esc(s.outcome)}</td><td class="num">${s.recorderConfidence ?? "—"}</td>
          <td class="num">${s.clarity ?? "—"}</td>
          <td class="num">${s.seconds != null ? mmss(s.seconds) : "—"}</td><td class="small">${esc(s.note)}</td></tr>`).join("")}
      </tbody>
    </table>

    <h3>Where practice diverges from the document</h3>
    ${r.practiceDelta.rows.length ? `<table>
      <thead><tr><th>Step</th><th>Manual says</th><th>Actually done</th></tr></thead><tbody>
      ${r.practiceDelta.rows.map((d) => `<tr><td>${esc(d.title)}${d.gotcha ? ` <span class="tag wound">GOTCHA</span>` : ""}</td>
        <td class="small">${esc(d.manualSays || "—")}</td><td class="small">${esc(d.actualPractice || "—")}</td></tr>`).join("")}
      </tbody></table>` : `<p class="small muted">No divergent steps recorded.</p>`}

    <h3>Provenance</h3>
    <p class="small muted mono">episode ${esc(r.episodeHash || "unsigned")}<br />report ${esc(r.integrity?.hash || "unsigned")}</p>

    <div class="actions">
      <button class="primary" data-action="export-report">Export report</button>
      <button data-action="print-report">Print</button>
      <button data-action="go-home" class="ghost">Done</button>
    </div>

    <details style="margin-top:18px"><summary>Report JSON</summary><pre>${esc(JSON.stringify(r, null, 2))}</pre></details>`;
}

/* ---------- runner timer ---------- */
let _timerHandle = null;
function tickTimer() {
  clearInterval(_timerHandle);
  const started = performance.now() - (S.run?.stepStart ?? performance.now());
  const paint = () => {
    const t = $("#timer");
    if (!t) return;
    const s = (performance.now() - (S.run?.stepStart ?? performance.now())) / 1000;
    t.textContent = mmss(s);
  };
  paint();
  _timerHandle = setInterval(paint, 500);
  void started;
}

/* ---------- editor media ---------- */
function bindEditorMedia() {
  const input = $("#photo-input");
  if (!input || input.dataset.bound) return;
  input.dataset.bound = "1";
  input.addEventListener("change", async () => {
    const file = input.files && input.files[0];
    const stepId = S.pendingStepId;
    input.value = "";
    if (!file || !stepId) return;
    try {
      const media = await fileToPhoto(file);
      const step = stepById(S.episode, stepId);
      if (step) { step.media.push(media); render(); }
    } catch (e) {
      flash("could not read that image");
    }
  });
}

let _audio = null;
async function recordAudio(stepId) {
  if (!window.MediaRecorder) return flash("audio not supported in this browser");
  if (_audio) { _audio.stop(); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const rec = new MediaRecorder(stream);
    const chunks = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
      const dataUrl = await new Promise((res) => {
        const r = new FileReader();
        r.onload = () => res(r.result);
        r.readAsDataURL(blob);
      });
      const step = stepById(S.episode, stepId);
      if (step) { step.media.push({ id: uid(), kind: "audio", name: "voice note", dataUrl }); render(); }
      _audio = null;
    };
    rec.start();
    _audio = rec;
    flash("recording… click Voice note again to stop");
    setTimeout(() => { if (_audio === rec) rec.stop(); }, AUDIO_MAX_MS);
  } catch (e) {
    flash("microphone unavailable");
  }
}

function flash(msg) {
  const el = $("#status");
  if (el) el.textContent = msg;
  setTimeout(() => { if (el) el.textContent = ""; }, 3200);
}

/* ---------- events ---------- */
document.addEventListener("click", async (ev) => {
  const btn = ev.target.closest("[data-action]");
  if (btn) {
    const a = btn.dataset.action;
    const stepId = btn.dataset.step;

    if (a === "go-home") { S.view = "home"; S.run = null; loadSaved(); render(); return; }
    if (a === "go-setup") { S.view = "setup"; render(); return; }

    if (a === "pick-episode") { $("#episode-file").click(); return; }
    if (a === "open-saved") {
      const row = S.saved.find((r) => r.key === btn.dataset.key);
      if (row) { await importEpisodeJSON(JSON.stringify(row.value)); }
      return;
    }

    if (a === "add-step") { addStep(S.episode); render(); return; }
    if (a === "del-step") { removeStep(S.episode, stepId); render(); return; }
    if (a === "move-up") { moveStep(S.episode, stepId, -1); render(); return; }
    if (a === "move-down") { moveStep(S.episode, stepId, 1); render(); return; }
    if (a === "set-conf") { stepById(S.episode, stepId).confidence = Number(btn.dataset.value); render(); return; }
    if (a === "toggle-gotcha") { const s = stepById(S.episode, stepId); s.gotcha = !s.gotcha; render(); return; }
    if (a === "attach-photo") {
      S.pendingStepId = stepId;
      const input = $("#photo-input");
      if (input) input.click();
      return;
    }
    if (a === "record-audio") { recordAudio(stepId); return; }
    if (a === "del-media") {
      for (const s of S.episode.steps) s.media = s.media.filter((m) => m.id !== btn.dataset.media);
      render();
      return;
    }

    if (a === "save-episode") {
      await put("episode:" + S.episode.id, S.episode, "episode");
      flash("saved on this machine");
      loadSaved();
      return;
    }
    if (a === "export-episode") {
      const text = await exportEpisodeJSON();
      download(`${slug(S.episode.procedure.name)}.episode.json`, text);
      flash("episode exported");
      return;
    }
    if (a === "export-report") {
      download(`${slug(S.report.procedure.name)}.report.json`, JSON.stringify(S.report, null, 2));
      flash("report exported");
      return;
    }
    if (a === "print-report") { window.print(); return; }

    if (a === "start-run") {
      startRun(S.episode, {
        name: $("#r-name")?.value,
        role: $("#r-role")?.value,
        priorExperience: $("#r-prior")?.value === "yes",
      });
      S.view = "runner";
      render();
      return;
    }
    if (a === "next-step") {
      const s = S.episode.steps[S.run.index];
      const chosen = document.querySelector("#outcomes button.on");
      if (!chosen) return flash("choose Done, Skipped or Blocked first");
      const clarity = Number(document.querySelector("#clarity button.on")?.dataset.clarity || 3);
      const differed = document.querySelector('[data-differed="1"]').classList.contains("on");
      answer(s.id, {
        outcome: chosen.dataset.outcome,
        clarity,
        differed,
        note: $("#note")?.value || "",
      });
      if (S.run.index >= S.episode.steps.length - 1) { await finishRun(); return; }
      S.run.index++;
      render();
      return;
    }
  }

  // runner option buttons (no data-action)
  const outcome = ev.target.closest("[data-outcome]");
  if (outcome) {
    for (const b of document.querySelectorAll("#outcomes button")) b.classList.remove("on");
    outcome.classList.add("on");
    return;
  }
  const clarity = ev.target.closest("[data-clarity]");
  if (clarity) {
    for (const b of document.querySelectorAll("#clarity button")) b.classList.remove("on");
    clarity.classList.add("on");
    return;
  }
  const differed = ev.target.closest("[data-differed]");
  if (differed) {
    for (const b of document.querySelectorAll("[data-differed]")) b.classList.remove("on");
    differed.classList.add("on");
    return;
  }
});

document.addEventListener("input", (ev) => {
  const el = ev.target;
  if (el.dataset && el.dataset.step && el.dataset.field) {
    const s = stepById(S.episode, el.dataset.step);
    if (s) s[el.dataset.field] = el.value;
    if (el.dataset.field === "title") S.sample = S.sample || /^sample/i.test(el.value);
  }
});

document.addEventListener("change", (ev) => {
  if (ev.target.id !== "episode-file") return;
  const file = ev.target.files && ev.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      await importEpisodeJSON(reader.result);
    } catch (e) {
      flash("not a valid episode file: " + e.message);
    }
  };
  reader.readAsText(file);
});

document.addEventListener("submit", (ev) => {
  if (ev.target.id !== "setup-form") return;
  ev.preventDefault();
  const val = (id) => document.getElementById(id)?.value || "";
  S.episode = newEpisode({
    procedureName: val("f-procedure"),
    taskId: val("f-task"),
    sourceManual: val("f-manual"),
    manualRevision: val("f-rev"),
    system: val("f-system"),
    risk: val("f-risk"),
    recorderName: val("f-name"),
    recorderRole: val("f-role"),
    yearsOnType: val("f-years") ? Number(val("f-years")) : null,
    date: val("f-date") || new Date().toISOString().slice(0, 10),
    location: val("f-location"),
  });
  S.sample = false;
  S.view = "editor";
  addStep(S.episode);
  render();
});

async function loadSaved() {
  S.saved = (await all("episode")).sort((a, b) => (a.at < b.at ? 1 : -1));
  if (S.view === "home") render();
}

/* ---------- programmatic API (used by the headless test) ---------- */
window.aeroep = {
  version: "1.0.0",
  schemas: { episode: SCHEMA_EPISODE, report: SCHEMA_REPORT },
  newEpisode,
  addStep,
  removeStep,
  moveStep,
  exportJSON: (ep) => exportEpisodeJSON(ep),
  importJSON: (text) => importEpisodeJSON(text),
  verify: (ep) => verifyEpisode(ep),
  startRun,
  answer,
  finishRun,
  reportJSON: () => JSON.stringify(S.report, null, 2),
  setEpisode: (ep) => { S.episode = ep; },
  state: () => ({ view: S.view, episode: S.episode, run: S.run, report: S.report, hashOk: S.hashOk }),
};

loadSaved();
render();
