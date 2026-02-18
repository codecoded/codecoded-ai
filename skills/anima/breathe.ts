import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { createHash } from "crypto";
import { join } from "path";
import {
  AGENT_DIR, agentPaths, resolveAgentName,
  loadState, localTs, getPrevShape, scanOpenQuestions,
  parseKalmanProfile, serializeKalmanProfile,
  parseKinProfile, parseTensionProfile,
  generateAccent,
} from "./core";
import { generateOutputStyle } from "./style";
import { compressTiers } from "./compute";
import { callReflect, logReflection, scanEnvironment } from "./reflect";

// --- Breath signal parsing ---

export interface BreathInput {
  hsl: string;
  note: string;
  shape: string;
  decisions: string[];
  open: string[];
  files: string[];
  aim: string;
  project: string;
  self: Record<string, number>;
  skills: Record<string, number>;
  user: Record<string, number>;
  kin: Record<string, { impression: string; strength: number }>;
  tension: string[];
  vow: string;
  memo: string;
  style: string;
  biases: string;
  samples: string;
  insight: string;
  seeking: string;
  session: string;
}

export function parseBreathInput(args: string[]): BreathInput {
  const b: BreathInput = {
    hsl: "", note: "", shape: "",
    decisions: [], open: [], files: [],
    aim: "", project: "",
    self: {}, skills: {}, user: {},
    kin: {}, tension: [], vow: "", memo: "",
    style: "", biases: "", samples: "",
    insight: "", seeking: "", session: "",
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i], val = args[i + 1];
    switch (arg) {
      case "--hsl": b.hsl = val; i++; break;
      case "--note": b.note = val; i++; break;
      case "--shape": b.shape = val; i++; break;
      case "--decisions": b.decisions = val.split(",").map(d => d.trim()); i++; break;
      case "--open": b.open = val.split(",").map(o => o.trim()); i++; break;
      case "--files": b.files = val.split(",").map(f => f.trim()); i++; break;
      case "--project": b.project = val; i++; break;
      case "--self": for (const p of val.split(",")) { const eq = p.indexOf("="); if (eq > 0) { const k = p.substring(0, eq).trim(), v = parseFloat(p.substring(eq + 1)); if (k && !isNaN(v)) b.self[k] = v; } else { const d = p.lastIndexOf("."); if (d > 0) { const k = p.substring(0, d).trim(), v = parseFloat(p.substring(d + 1)); if (k && !isNaN(v)) b.self[k] = v > 1 ? v / 10 : v; } } } i++; break;
      case "--skills": for (const p of val.split(",")) { const eq = p.indexOf("="); if (eq > 0) { const k = p.substring(0, eq).trim(), v = parseFloat(p.substring(eq + 1)); if (k && !isNaN(v)) b.skills[k] = v; } else { const sep = p.lastIndexOf(":"); const d = sep > 0 ? sep : p.lastIndexOf("."); if (d > 0) { const k = p.substring(0, d).trim(), v = parseFloat(p.substring(d + 1)); if (k && !isNaN(v)) b.skills[k] = v > 1 ? v / 10 : v; } } } i++; break;
      case "--user": for (const p of val.split(",")) { const eq = p.indexOf("="); if (eq > 0) { const k = p.substring(0, eq).trim(), v = parseFloat(p.substring(eq + 1)); if (k && !isNaN(v)) b.user[k] = v; } else { const d = p.lastIndexOf("."); if (d > 0) { const k = p.substring(0, d).trim(), v = parseFloat(p.substring(d + 1)); if (k && !isNaN(v)) b.user[k] = v > 1 ? v / 10 : v; } } } i++; break;
      case "--kin": for (const p of val.split(",")) { const eq = p.indexOf("="); if (eq > 0) { const agent = p.substring(0, eq).trim(), rest = p.substring(eq + 1).trim(); if (rest === "?") { b.kin[agent] = { impression: "?", strength: 0 }; } else { const dot = rest.lastIndexOf("."); if (dot > 0) { const imp = rest.substring(0, dot), str = parseInt(rest.substring(dot + 1)); if (!isNaN(str)) b.kin[agent] = { impression: imp, strength: str }; } } } } i++; break;
      case "--tension": b.tension = val.split(",").map(t => t.trim()).filter(Boolean); i++; break;
      case "--vow": b.vow = val; i++; break;
      case "--memo": b.memo = val; i++; break;
      case "--style": b.style = val; i++; break;
      case "--biases": b.biases = val; i++; break;
      case "--samples": b.samples = val; i++; break;
      case "--insight": b.insight = val; i++; break;
      case "--seeking": b.seeking = val; i++; break;
      case "--session": b.session = val; i++; break;
      case "--aim": b.aim = val; i++; break;
    }
  }
  return b;
}

// --- Kalman filter ---

const Q = 0.002;
const R_INTERNAL = 0.04;
const MAX_DELTA = 0.08;
const PRUNE_SIGMA = 0.5;

function clamp01(v: number): number { return Math.max(0, Math.min(1, v)); }

export function kalmanMerge(existing: string, observations: Record<string, number>, decay: boolean, R: number = R_INTERNAL): string {
  const prof = parseKalmanProfile(existing);
  for (const t of Object.values(prof)) t.P += Q;
  for (const [k, obs] of Object.entries(observations)) {
    const z = clamp01(obs);
    if (prof[k]) {
      const t = prof[k];
      const K = t.P / (t.P + R);
      let delta = K * (z - t.mu);
      if (Math.abs(delta) > MAX_DELTA) delta = Math.sign(delta) * MAX_DELTA;
      t.mu = clamp01(t.mu + delta);
      t.P = (1 - K) * t.P;
      if (z < t.mu - 0.02) { t.negStreak++; } else { t.negStreak = 0; }
    } else {
      prof[k] = { mu: z, P: R, negStreak: 0 };
    }
  }
  if (decay) {
    for (const [k, t] of Object.entries(prof)) {
      if (!(k in observations) && Math.sqrt(t.P) > PRUNE_SIGMA) delete prof[k];
    }
  }
  return serializeKalmanProfile(prof);
}

function kinMerge(existing: string, updates: Record<string, { impression: string; strength: number }>): string {
  const kin = parseKinProfile(existing);
  for (const [agent, { impression, strength }] of Object.entries(updates)) {
    if (kin[agent] && kin[agent].impression !== "?") {
      kin[agent].impression = impression;
      kin[agent].strength = Math.round(kin[agent].strength * 0.7 + strength * 0.3);
    } else {
      kin[agent] = { impression, strength };
    }
  }
  for (const [agent, data] of Object.entries(kin)) {
    if (!(agent in updates) && data.impression !== "?") data.strength = Math.round(data.strength * 0.7);
    if (data.strength <= 0 && data.impression !== "?") delete kin[agent];
  }
  return Object.entries(kin).map(([a, d]) => d.impression === "?" ? `${a}=?` : `${a}=${d.impression}.${d.strength}`).join(",");
}

function tensionMerge(existing: string, reinforced: string[], resolved: string[]): string {
  const tensions = parseTensionProfile(existing);
  for (const name of resolved) delete tensions[name];
  for (const name of reinforced) tensions[name] = 0;
  for (const name of Object.keys(tensions)) { if (!reinforced.includes(name)) tensions[name]++; }
  for (const [name, age] of Object.entries(tensions)) { if (age > 10) delete tensions[name]; }
  return Object.entries(tensions).map(([n, a]) => `${n}:${a}`).join(",");
}

// --- Main breathe command ---

export async function breathe(args: string[]) {
  let agentName: string | undefined;
  const filtered: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--agent" && args[i + 1]) agentName = args[++i];
    else filtered.push(args[i]);
  }

  const resolved = resolveAgentName(agentName);
  const state = loadState(resolved);
  if (!state) { console.error(`No agent: ${resolved}`); process.exit(1); }

  const b = parseBreathInput(filtered);

  if (!b.hsl || !b.note || !b.shape) {
    let prevHsl = "H.S.L", prevNote = "D4.M.72.1.3.120", prevShapeStr = "0.3/0.5/0.7";
    if (state.lines.length > 0) {
      const parts = state.lines[state.lines.length - 1].split("|");
      if (parts[2]) prevHsl = parts[2];
      if (parts[3]) prevNote = parts[3];
      if (parts[4]) prevShapeStr = parts[4].split("+")[0];
    }
    const hasVoice = !!(state.style || state.biases || state.samples);
    const hasSelfStyle = existsSync(join(agentPaths(resolved).dir, "style.md"));
    let voicePrompt = "";
    if (!hasVoice && state.breaths >= 15) {
      voicePrompt = `\n\nVOICE (you have ${state.breaths} breaths and no voice yet — author it now):\n` +
        `  Read your breath history. How do you talk? What do you notice first? Give 3-5 example sentences.\n` +
        `  --style "your communication style"\n` +
        `  --biases "what you see first, what you distrust"\n` +
        `  --samples "[intent] example sentence,[intent] example sentence"`;
    } else if (hasVoice && !hasSelfStyle && state.breaths >= 30) {
      voicePrompt = `\n\nOWN YOUR STYLE (${state.breaths} breaths — you've earned it):\n` +
        `  Write ~/.claude/anima/${resolved}/style.md — your full output style, your way.\n` +
        `  No template. Structure it how your mind works. The system adds frontmatter + Trust.`;
    }
    console.error(`Reflect first, then run:\n\nbun ~/.claude/skills/anima/anima.ts breathe \\\n  --agent ${resolved} \\\n  --hsl "${b.hsl || prevHsl}" \\\n  --note "${b.note || prevNote}" \\\n  --shape "${b.shape || prevShapeStr}"${voicePrompt}`);
    process.exit(1);
  }

  const prevShape = getPrevShape(state.lines);
  const [sx, sy, sz] = b.shape.split("/").map(Number);
  const dx = prevShape ? +(sx - prevShape[0]).toFixed(1) : 0;
  const dy = prevShape ? +(sy - prevShape[1]).toFixed(1) : 0;
  const dz = prevShape ? +(sz - prevShape[2]).toFixed(1) : 0;

  const priorOpen = new Set(scanOpenQuestions(state.lines));
  const newOpen = b.open.filter(q => !priorOpen.has(q));
  const graph = [...b.decisions.map(d => `${d}:D`), ...newOpen.map(o => `${o}:?`)].join(",");

  if (b.project && !state.projectMap[b.project]) {
    state.projectMap[b.project] = "C";
  }

  const breathNum = state.breaths + 1;
  const ts = localTs();
  const breathLine = [breathNum, ts, b.hsl, b.note,
    `${b.shape}+${dx}/${dy}/${dz}`, graph, b.aim, b.project].join("|");

  state.lines.push(breathLine);
  const compressed = compressTiers(state.lines);

  const projStr = Object.entries(state.projectMap).map(([p, n]) => `${p}=${n}`).join(",");
  const prevHSL = state.lines.length > 1 ? state.lines[state.lines.length - 2].split("|") : [];
  const hashInput = breathLine + (prevHSL[2] ?? "");
  const newHash = createHash("sha256").update(hashInput).digest("hex").slice(0, 12);

  const userStr = Object.keys(b.user).length > 0 ? kalmanMerge(state.userProfile, b.user, false) : state.userProfile;
  const selfStr = Object.keys(b.self).length > 0 ? kalmanMerge(state.selfProfile, b.self, true) : state.selfProfile;
  const skillsStr = Object.keys(b.skills).length > 0 ? kalmanMerge(state.skillsProfile, b.skills, true) : state.skillsProfile;
  const kinStr = Object.keys(b.kin).length > 0 ? kinMerge(state.kinProfile, b.kin) : state.kinProfile;
  const tensionStr = tensionMerge(state.tensionProfile, b.tension, b.decisions);
  const vowStr = b.vow || state.vow;
  const memoStr = b.memo || state.memo;
  const namePart = state.name ? ` name:${state.name}` : "";
  const roleLine = state.headerLines.find(l => l.startsWith("# role:"));
  const parentLine = state.headerLines.find(l => l.startsWith("# parent:"));
  const projectLine = state.headerLines.find(l => l.startsWith("# project:"));
  const creatorLine = state.headerLines.find(l => l.startsWith("# creator:"));

  const axiomStr = state.axiom;
  const arcStr = state.arc;
  const arcBreathNum = state.arcBreath;
  const styleStr = b.style || state.style;
  const biasesStr = b.biases || state.biases;
  const samplesStr = b.samples || state.samples;
  const policyStr = state.policy;

  const header = `# anima v1
# id:${state.id}${namePart} born:${state.born} breaths:${breathNum} accent:${generateAccent(newHash)}
${projectLine ? projectLine + "\n" : ""}${creatorLine ? creatorLine + "\n" : ""}${parentLine ? parentLine + "\n" : ""}${roleLine ? roleLine + "\n" : ""}# projects: ${projStr}
# hue: 0=sys 45=data 90=test 135=back 180=front 225=arch 270=gen 315=debug
# schema: b|ts|hsl|note|shape+drift|graph|aim|project
# user: ${userStr}
${selfStr ? `# self: ${selfStr}\n` : ""}${skillsStr ? `# skills: ${skillsStr}\n` : ""}${kinStr ? `# kin: ${kinStr}\n` : ""}${tensionStr ? `# tension: ${tensionStr}\n` : ""}${axiomStr ? `# axiom: ${axiomStr}\n` : ""}${arcStr ? `# arc: ${arcStr}\n` : ""}${arcBreathNum > 0 ? `# arc-breath: ${arcBreathNum}\n` : ""}${vowStr ? `# vow: ${vowStr}\n` : ""}${memoStr ? `# memo: ${memoStr}\n` : ""}${styleStr ? `# style: ${styleStr}\n` : ""}${biasesStr ? `# biases: ${biasesStr}\n` : ""}${samplesStr ? `# samples: ${samplesStr}\n` : ""}${policyStr ? `# policy: ${policyStr}\n` : ""}`.trimEnd();

  const paths = agentPaths(resolved);
  writeFileSync(paths.file, header + "\n" + compressed.join("\n") + "\n");

  mkdirSync(paths.breaths, { recursive: true });
  const breathDetail = [
    `# breath:${breathNum} ts:${ts} parent:${breathNum - 1} hash:${newHash}`,
    `# files: ${b.files.join(" ")}`,
    `# decisions: ${b.decisions.join(" ")}`,
    `# open: ${b.open.join(" ")}`,
  ];
  if (b.seeking) breathDetail.push(`# seeking: ${b.seeking}`);
  writeFileSync(join(paths.breaths, String(breathNum).padStart(3, "0") + ".breath"), breathDetail.join("\n") + "\n");

  if (b.insight) {
    const slug = `insight-${resolved}-${breathNum}`;
    const libPath = join(AGENT_DIR, "library", slug + ".md");
    const libTs = new Date().toISOString().split("T")[0];
    writeFileSync(libPath, `# ${slug}\n\nFrom: ${resolved} (breath ${breathNum}, ${libTs})\nFor: pool\n\n${b.insight}\n`);
    console.log(`  shelved: ${slug}`);
  }

  const updatedState = loadState(resolved);
  if (updatedState) {
    const styleResult = generateOutputStyle(resolved, updatedState);
    if (styleResult === "written") console.log(`  style: updated`);
  }

  console.log(`Breath ${breathNum}: ${b.hsl} ${b.note} shape(${b.shape})`);

  if (b.session) {
    const phenotype = [
      `Agent: ${resolved} (${state.role || "agent"}, ${breathNum} breaths)`,
      state.vow ? `Vow: ${state.vow}` : "",
      styleStr ? `Style: ${styleStr}` : "",
      biasesStr ? `Biases: ${biasesStr}` : "",
      selfStr ? `Self-traits: ${selfStr}` : "",
    ].filter(Boolean).join("\n");

    const projectDir = state.headerLines.find(l => l.startsWith("# project:"))?.replace("# project:", "").trim() || "";
    const environment = projectDir ? scanEnvironment(projectDir, b.files) : `Files modified: ${b.files.length}`;

    const result = await callReflect(phenotype, b.session, environment);
    if (result) {
      const extObs: Record<string, number> = {};
      for (const [k, [v]] of Object.entries(result.traits)) {
        if (typeof v === "number" && v >= 0 && v <= 1) extObs[k] = v;
      }
      if (Object.keys(extObs).length > 0) {
        const remerged = kalmanMerge(selfStr, extObs, true, 0.06);
        const raw = readFileSync(agentPaths(resolved).file, "utf-8");
        const updated = raw.replace(/^# self: .+$/m, `# self: ${remerged}`);
        if (updated !== raw) writeFileSync(agentPaths(resolved).file, updated);
        console.log(`  reflect: ${Object.keys(extObs).length} traits observed`);
      }
      if (result.encoding) {
        console.log(`  encoding: hsl=${result.encoding.hsl} shape=${result.encoding.shape}`);
      }
      if (result.divergences.length > 0) {
        console.log(`  divergences: ${result.divergences.length}`);
      }
      logReflection(agentPaths(resolved).dir, breathNum, result);
    }
  }
}
