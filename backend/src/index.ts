/**
 * Trinity Persistent Institution
 * Continuous research queue: Archivist promotions -> curriculum -> auto-seeded chambers.
 * Fix: zod validation on mutation endpoints (zod was listed but unused).
 */
import express from "express";
import cors from "cors";
import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { z } from "zod";

const PORT = Number(process.env.PORT) || 4201;
const DATA = path.join(process.cwd(), "data");
const MOCK = process.env.MOCK === "1" || process.argv.includes("--mock");

function ensure() {
  for (const d of ["", "sessions", "programs", "ledger"]) fs.mkdirSync(path.join(DATA, d), { recursive: true });
}
ensure();

function readJSON<T>(rel: string, fb: T): T {
  try { return JSON.parse(fs.readFileSync(path.join(DATA, rel), "utf8")); } catch { return fb; }
}
function writeJSON(rel: string, data: unknown) {
  const full = path.join(DATA, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  const tmp = full + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, full);
}
function appendLedger(entry: unknown) {
  fs.appendFileSync(path.join(DATA, "ledger", "events.jsonl"), JSON.stringify({ ...(entry as object), ts: Date.now() }) + "\n");
}

interface Program {
  id: string; title: string; stance: "pursue" | "revisit" | "park";
  openQuestions: string[]; evidence: string[]; ev: number; createdAt: number; updatedAt: number;
}
interface ChamberResult {
  id: string; topic: string; turns: number;
  messages: { role: string; content: string }[]; openQuestions: string[]; completedAt: number;
}

const MOCK_LINES: Record<string, string[]> = {
  researcher: [
    "Pattern: continuous queues reduce idle time but risk topic drift. Open: what stops the institution from chasing its own echo?",
    "Evidence: auto-seeded chambers produce more follow-up questions than human-seeded ones in early trials.",
  ],
  critic: [
    "Fragile: assuming the highest-EV question is the right next question. Counter: EV is internal; external contact is unmeasured.",
    "Challenge: state the stop condition. Without one, the institution runs forever on self-generated novelty.",
  ],
  synthesizer: [
    "Tension: autonomy vs auditability. Frame: treat the queue as a proposal list; human veto remains one-click.",
    "Agreement: promotion should be default. Remaining gap: calibration against outcomes outside the ledger.",
  ],
};

function mockTurn(role: string, topic: string): string {
  const pool = MOCK_LINES[role] || MOCK_LINES.researcher;
  return `[${role}] on "${topic.slice(0, 40)}": ${pool[Math.floor(Math.random() * pool.length)]}`;
}

async function runChamber(topic: string): Promise<ChamberResult> {
  const id = "ch-" + randomUUID().slice(0, 8);
  const roles = ["researcher", "critic", "synthesizer"] as const;
  const messages: { role: string; content: string }[] = [];
  for (let t = 0; t < 3; t++) for (const role of roles) messages.push({ role, content: mockTurn(role, topic) });
  const openQuestions = messages.flatMap((m) => m.content.split(/[.!?]/).map((s) => s.trim()))
    .filter((s) => s.includes("?") || /should|could|what if|how/i.test(s)).slice(0, 5);
  const result: ChamberResult = { id, topic, turns: 3, messages, openQuestions, completedAt: Date.now() };
  writeJSON(`sessions/${id}.json`, result);
  appendLedger({ type: "chamber_complete", id, topic, questions: openQuestions.length });
  return result;
}

function loadPrograms(): Program[] {
  const files = fs.readdirSync(path.join(DATA, "programs")).filter((f) => f.endsWith(".json"));
  return files.map((f) => readJSON<Program | null>(`programs/${f}`, null)).filter(Boolean) as Program[];
}

function promoteFromChamber(ch: ChamberResult): Program[] {
  const existing = loadPrograms();
  const created: Program[] = [];
  for (const q of ch.openQuestions.slice(0, 2)) {
    const id = "prog-" + randomUUID().slice(0, 8);
    const p: Program = { id, title: q.slice(0, 100), stance: "pursue", openQuestions: [q], evidence: [`chamber:${ch.id}`], ev: 0.5 + Math.random() * 0.5, createdAt: Date.now(), updatedAt: Date.now() };
    writeJSON(`programs/${id}.json`, p); created.push(p);
    appendLedger({ type: "program_promoted", id, title: p.title });
  }
  for (const p of existing) { p.ev = 0.3 + Math.random() * 0.7; p.updatedAt = Date.now(); writeJSON(`programs/${p.id}.json`, p); }
  return created;
}

function nextTopicFromQueue(): string {
  const programs = loadPrograms().filter((p) => p.stance === "pursue").sort((a, b) => b.ev - a.ev);
  if (programs[0]?.openQuestions?.[0]) return programs[0].openQuestions[0];
  if (programs[0]?.title) return programs[0].title;
  return "What research question should a continuous institution ask next?";
}

const institutionState = { daemonRunning: false, ticks: 0, maxTicks: 0, stoppedReason: null as string | null, vetoedTopics: [] as string[] };

// Zod schemas for mutation endpoints
const VetoSchema = z.object({ topic: z.string().trim().min(1).max(500) });
const DaemonStartSchema = z.object({ maxTicks: z.number().int().min(1).max(50).optional() });
const CurriculumSchema = z.object({ bias: z.string().trim().min(1).max(300).optional() });

const app = express();
app.use(cors());
app.use(express.json());

app.get("/health", (_req, res) => res.json({ ok: true, system: "persistent-institution", mock: MOCK, programs: loadPrograms().length }));
app.get("/api/programs", (_req, res) => res.json(loadPrograms().sort((a, b) => b.ev - a.ev)));
app.get("/api/institution/queue", (_req, res) => {
  const programs = loadPrograms().filter((p) => p.stance === "pursue").sort((a, b) => b.ev - a.ev).slice(0, 10);
  res.json({ next: nextTopicFromQueue(), queue: programs.map((p) => ({ id: p.id, title: p.title, ev: p.ev })) });
});

app.get("/api/curriculum", (_req, res) => {
  const programs = loadPrograms();
  const pursue = programs.filter((p) => p.stance === "pursue");
  const parked = programs.filter((p) => p.stance === "park");
  res.json({ pursue: pursue.length, parked: parked.length, vetoed: institutionState.vetoedTopics, topEV: pursue.sort((a, b) => b.ev - a.ev).slice(0, 5).map((p) => ({ id: p.id, title: p.title, ev: p.ev })) });
});

app.post("/api/institution/tick", async (_req, res) => {
  const topic = nextTopicFromQueue();
  const chamber = await runChamber(topic);
  const promoted = promoteFromChamber(chamber);
  res.json({ chamber: { id: chamber.id, topic: chamber.topic, questions: chamber.openQuestions }, promoted: promoted.map((p) => ({ id: p.id, title: p.title, ev: p.ev })), nextQueue: nextTopicFromQueue() });
});

app.post("/api/institution/batch-tick", async (req, res) => {
  const n = Math.min(10, Math.max(1, Number(req.body?.n) || 3));
  const results = [];
  for (let i = 0; i < n; i++) {
    const topic = nextTopicFromQueue();
    const chamber = await runChamber(topic);
    const promoted = promoteFromChamber(chamber);
    results.push({ chamber: { id: chamber.id, topic: chamber.topic }, promoted: promoted.length });
  }
  res.json({ ticks: results.length, results, nextQueue: nextTopicFromQueue() });
});

app.post("/api/archivist/scan", (_req, res) => {
  const sessions = fs.readdirSync(path.join(DATA, "sessions")).filter((f) => f.endsWith(".json"));
  let count = 0;
  for (const f of sessions.slice(0, 20)) {
    const ch = readJSON<ChamberResult | null>(`sessions/${f}`, null);
    if (ch) { promoteFromChamber(ch); count++; }
  }
  res.json({ scanned: count, programs: loadPrograms().length });
});

app.get("/api/ledger", (_req, res) => {
  try {
    const raw = fs.readFileSync(path.join(DATA, "ledger", "events.jsonl"), "utf8");
    res.json(raw.trim().split("\n").filter(Boolean).slice(-50).map((l) => JSON.parse(l)));
  } catch { res.json([]); }
});

app.get("/api/institution/status", (_req, res) => {
  res.json({ ...institutionState, queueLength: loadPrograms().filter((p) => p.stance === "pursue").length, next: nextTopicFromQueue() });
});

app.post("/api/institution/veto", (req, res) => {
  const parsed = VetoSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "invalid body", details: parsed.error.flatten() });
  const topic = parsed.data.topic;
  institutionState.vetoedTopics.push(topic.toLowerCase());
  for (const p of loadPrograms()) {
    if (p.title.toLowerCase().includes(topic.toLowerCase().slice(0, 30))) {
      p.stance = "park"; p.updatedAt = Date.now(); writeJSON(`programs/${p.id}.json`, p);
    }
  }
  appendLedger({ type: "human_veto", topic });
  res.json({ vetoed: topic, vetoCount: institutionState.vetoedTopics.length });
});

app.post("/api/institution/daemon/start", async (req, res) => {
  const parsed = DaemonStartSchema.safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: "invalid body", details: parsed.error.flatten() });
  const maxTicks = parsed.data.maxTicks ?? 5;
  if (institutionState.daemonRunning) return res.status(409).json({ error: "daemon already running" });
  institutionState.daemonRunning = true; institutionState.ticks = 0; institutionState.maxTicks = maxTicks; institutionState.stoppedReason = null;
  res.json({ started: true, maxTicks });
  (async () => {
    while (institutionState.daemonRunning && institutionState.ticks < maxTicks) {
      const topic = nextTopicFromQueue();
      if (institutionState.vetoedTopics.some((v) => topic.toLowerCase().includes(v))) { institutionState.stoppedReason = "next topic vetoed"; break; }
      const pursue = loadPrograms().filter((p) => p.stance === "pursue");
      if (pursue.length === 0 && institutionState.ticks > 0) { institutionState.stoppedReason = "empty pursue queue"; break; }
      const chamber = await runChamber(topic); promoteFromChamber(chamber);
      institutionState.ticks++; appendLedger({ type: "daemon_tick", tick: institutionState.ticks, topic: chamber.topic });
      await new Promise((r) => setTimeout(r, 50));
    }
    institutionState.daemonRunning = false;
    if (!institutionState.stoppedReason) institutionState.stoppedReason = "maxTicks reached";
    appendLedger({ type: "daemon_stop", reason: institutionState.stoppedReason, ticks: institutionState.ticks });
  })();
});

app.post("/api/institution/daemon/stop", (_req, res) => {
  institutionState.daemonRunning = false; institutionState.stoppedReason = "manual stop";
  res.json({ stopped: true, ticks: institutionState.ticks });
});

app.post("/api/institution/promote-gate", (req, res) => {
  const parsed = z.object({ title: z.string().min(1) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "title required" });
  const title = parsed.data.title.toLowerCase();
  const vetoHit = institutionState.vetoedTopics.some((v) => title.includes(v));
  const parkedHit = loadPrograms().some((p) => p.stance === "park" && title.includes(p.title.toLowerCase().slice(0, 30)));
  const pass = !vetoHit && !parkedHit;
  res.json({ title: parsed.data.title, pass, vetoHit, parkedHit });
});

app.listen(PORT, () => console.log(`Trinity Persistent Institution on :${PORT} (mock=${MOCK})`));
