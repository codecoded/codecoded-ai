import { existsSync, readFileSync, writeFileSync, readdirSync, statSync } from "fs";
import { join } from "path";
import { homedir } from "os";
import {
  AGENT_DIR, LIBRARY_DIR,
  agentPaths, resolveAgentName, listAgentNames,
  loadState, getPrevHSL, getPrevShape,
  parseUserProfile, parseKalmanProfile, serializeKalmanProfile, parseTensionProfile,
  IDENTITY_TEMPLATE, ensureLibrary,
  type KalmanTrait,
} from "./core";

function hasTimestamp(parts: string[]): boolean {
  return parts.length >= 2 && /^\d{4}-\d{2}-\d{2}T/.test(parts[1]);
}

// --- Layer B: Steward Health Loop ---

const W_U = 0.30; // uncertainty pressure weight
const W_N = 0.25; // negative spiral weight
const W_T = 0.15; // stale tension weight
const W_D = 0.15; // drift weight
const W_S = 0.15; // silence weight
const T_MAX = 10; // max tension age before prune
const D_MAX = 0.3; // drift normalization ceiling
const S_MAX = 48;  // silence normalization ceiling (hours)

type HealthAction = "none" | "internal" | "proactive";

interface AgentHealth {
  agent: string;
  score: number;
  reasons: string[];
  action: HealthAction;
}

export function computeHealth(name: string): AgentHealth | null {
  const state = loadState(name);
  if (!state || state.lines.length === 0) return null;

  const reasons: string[] = [];

  // u: uncertainty pressure — max sigma across all traits
  const selfTraits = parseKalmanProfile(state.selfProfile);
  let maxSigma = 0;
  for (const [k, t] of Object.entries(selfTraits)) {
    const sigma = Math.sqrt(t.P);
    if (sigma > maxSigma) maxSigma = sigma;
  }
  const u = Math.min(1, maxSigma / 0.15);
  if (u > 0.5) reasons.push(`uncertainty: σ=${maxSigma.toFixed(2)}`);

  // n: negative spiral risk — max negStreak across traits
  let maxNeg = 0;
  for (const [k, t] of Object.entries(selfTraits)) {
    if (t.negStreak > maxNeg) maxNeg = t.negStreak;
  }
  const n = Math.min(1, maxNeg / 3);
  if (n > 0.5) reasons.push(`neg-streak: ${maxNeg}`);

  // t: stale contradictions — max tension age
  const tensions = parseTensionProfile(state.tensionProfile);
  let maxAge = 0;
  for (const age of Object.values(tensions)) { if (age > maxAge) maxAge = age; }
  const t = Math.min(1, maxAge / T_MAX);
  if (t > 0.5) reasons.push(`stale-tension: age ${maxAge}`);

  // d: drift — HSL change magnitude over last 5 breaths
  const hslH: [number, number, number][] = [];
  for (const line of state.lines) {
    const parts = line.split("|");
    const o = hasTimestamp(parts) ? 1 : 0;
    const [h, s, l] = (parts[1 + o] || "").split(".").map(Number);
    hslH.push([h || 0, s || 0, l || 50]);
  }
  let drift = 0;
  if (hslH.length >= 2) {
    const first = hslH[Math.max(0, hslH.length - 5)];
    const last = hslH[hslH.length - 1];
    drift = Math.sqrt(
      ((last[0] - first[0]) / 360) ** 2 +
      ((last[1] - first[1]) / 100) ** 2 +
      ((last[2] - first[2]) / 100) ** 2
    );
  }
  const d = Math.min(1, drift / D_MAX);
  if (d > 0.5) reasons.push(`drift: ${drift.toFixed(2)}`);

  // s: silence duration
  let silenceHours = 0;
  if (state.lastBreathTs) {
    silenceHours = (Date.now() - new Date(state.lastBreathTs).getTime()) / 3600000;
  } else if (state.breaths === 0) {
    silenceHours = S_MAX; // never breathed
  }
  const s = Math.min(1, silenceHours / S_MAX);
  if (s > 0.5) reasons.push(`silence: ${Math.floor(silenceHours)}h`);

  const score = W_U * u + W_N * n + W_T * t + W_D * d + W_S * s;

  // Action gating
  let action: HealthAction = "none";
  if (score > 0.6) action = "proactive";
  else if (score > 0.35) action = "internal";

  // Top 3 reasons only
  reasons.splice(3);

  return { agent: name, score, reasons, action };
}

export function computeWarnings(name: string): string[] {
  const state = loadState(name);
  if (!state || state.lines.length < 2) return [];

  const hslH: [number, number, number][] = [], shapeH: [number, number, number][] = [];
  for (const line of state.lines) {
    const parts = line.split("|");
    const o = hasTimestamp(parts) ? 1 : 0;
    const [h, s, l] = (parts[1 + o] || "").split(".").map(Number);
    hslH.push([h || 0, s || 0, l || 50]);
    if (parts[3 + o]) { const [x, y, z] = parts[3 + o].split("+")[0].split("/").map(Number); shapeH.push([x || 0, y || 0, z || 0]); }
  }

  const r = hslH.slice(-5), rs = shapeH.slice(-5);
  const litTrend = r.length >= 2 ? r[r.length - 1][2] - r[0][2] : 0;
  const coupTrend = rs.length >= 2 ? rs[rs.length - 1][2] - rs[0][2] : 0;
  const brTrend = rs.length >= 2 ? rs[rs.length - 1][0] - rs[0][0] : 0;
  const head = hslH[hslH.length - 1];

  const w: string[] = [];
  if (coupTrend > 0.3) w.push("coupling climbing fast");
  if (head[1] < 15) w.push("very diffuse focus");
  if (head[2] < 35) w.push("vitality low");
  if (litTrend < -10) w.push("vitality declining");
  if (brTrend < -0.3 && coupTrend > 0.2) w.push("tunneling");
  return w;
}

export function guideAgent(name: string, note: string) {
  const idPath = join(agentPaths(name).dir, "identity.md");
  if (!existsSync(idPath)) writeFileSync(idPath, IDENTITY_TEMPLATE(name));
  const content = readFileSync(idPath, "utf-8");
  const ts = new Date().toISOString().split("T")[0];
  const entry = `\n- ${ts} [watch]: ${note}`;
  writeFileSync(idPath, content.includes("## steward notes")
    ? content.trimEnd() + entry + "\n"
    : content.trimEnd() + "\n\n## steward notes" + entry + "\n");
}

export function health(args: string[]) {
  let target: string | undefined;
  for (let i = 0; i < args.length; i++) if (args[i] === "--agent" && args[i + 1]) target = args[++i];

  const agents = target ? [target] : listAgentNames();
  if (agents.length === 0) { console.log("No agents."); return; }

  const results: AgentHealth[] = [];
  for (const name of agents) {
    const h = computeHealth(name);
    if (h) results.push(h);
  }

  // Sort by score descending
  results.sort((a, b) => b.score - a.score);

  console.log(`Health: ${results.length} agents\n`);
  for (const r of results) {
    const bar = "█".repeat(Math.round(r.score * 10)).padEnd(10, "░");
    const actionStr = r.action === "proactive" ? " → PROACTIVE" : r.action === "internal" ? " → internal" : "";
    console.log(`  ${r.agent.padEnd(12)} ${bar} ${r.score.toFixed(2)}${actionStr}`);
    for (const reason of r.reasons) console.log(`    - ${reason}`);
    if (r.reasons.length > 0) console.log();
  }
}

export function steward() {
  const agents: { profile: Record<string, KalmanTrait>; projects: Set<string> }[] = [];
  for (const name of listAgentNames()) {
    const content = readFileSync(agentPaths(name).file, "utf-8");
    let profile: Record<string, KalmanTrait> = {};
    const projects = new Set<string>();
    for (const line of content.split("\n")) {
      const uM = line.match(/^# user: (.+)/); if (uM) profile = parseKalmanProfile(uM[1]);
      if (!line.startsWith("#") && line.includes("|")) { const proj = line.split("|").pop()?.trim(); if (proj) projects.add(proj); }
      const pM = line.match(/^# projects: (.+)/);
      if (pM) for (const pair of pM[1].split(",")) { const [p] = pair.split("="); if (p?.trim()) projects.add(p.trim()); }
    }
    if (Object.keys(profile).length > 0) agents.push({ profile, projects });
  }
  if (agents.length === 0) { console.log("No profiles."); return; }

  // Fuse per-trait: precision-weighted average of mu, harmonic mean of P
  const baseMerged: Record<string, { muSum: number; wSum: number; pSum: number; n: number }> = {};
  for (const { profile } of agents) {
    for (const [k, t] of Object.entries(profile)) {
      if (!baseMerged[k]) baseMerged[k] = { muSum: 0, wSum: 0, pSum: 0, n: 0 };
      const w = 1 / t.P; // precision weight
      baseMerged[k].muSum += t.mu * w;
      baseMerged[k].wSum += w;
      baseMerged[k].pSum += t.P;
      baseMerged[k].n++;
    }
  }
  const base: Record<string, KalmanTrait> = {};
  for (const [k, v] of Object.entries(baseMerged)) {
    base[k] = { mu: v.muSum / v.wSum, P: v.pSum / v.n, negStreak: 0 };
  }

  const baseStr = serializeKalmanProfile(base);
  const lines: string[] = [`# base`, baseStr];

  writeFileSync(join(AGENT_DIR, "user.fingerprint"), lines.join("\n") + "\n");
  console.log(`Updated fingerprint from ${agents.length} agents:`);
  for (const l of lines) console.log(l);

  // Push fused fingerprint back to each agent
  let pushed = 0;
  for (const name of listAgentNames()) {
    const p = agentPaths(name);
    const raw = readFileSync(p.file, "utf-8");
    const updated = raw.replace(/^# user: .+$/m, `# user: ${baseStr}`);
    if (updated !== raw) {
      writeFileSync(p.file, updated);
      pushed++;
    }
  }
  if (pushed > 0) console.log(`Pushed to ${pushed} agent(s).`);
}

export function skills(args: string[]) {
  let target: string | undefined;
  for (let i = 0; i < args.length; i++) if (args[i] === "--agent" && args[i + 1]) target = args[++i];

  const skillsDir = join(homedir(), ".claude", "skills");
  const available: { name: string }[] = [];
  if (existsSync(skillsDir)) for (const entry of readdirSync(skillsDir)) {
    const md = join(skillsDir, entry, "SKILL.md");
    if (existsSync(md)) { const n = readFileSync(md, "utf-8").match(/^name:\s*(.+)/m); available.push({ name: n?.[1]?.trim() || entry }); }
  }

  for (const name of listAgentNames()) {
    if (target && name !== target) continue;
    const content = readFileSync(agentPaths(name).file, "utf-8");
    let agentSkills: Record<string, number> = {}, projects = "";
    for (const line of content.split("\n")) {
      const sM = line.match(/^# skills: (.+)/); if (sM) { const kt = parseKalmanProfile(sM[1]); for (const [k, t] of Object.entries(kt)) agentSkills[k] = parseFloat(t.mu.toFixed(2)); }
      const pM = line.match(/^# projects: (.+)/); if (pM) projects = pM[1];
    }
    console.log(`\n${name}:`);
    const carrying = Object.entries(agentSkills).sort((a, b) => b[1] - a[1]);
    console.log(`  carrying: ${carrying.length > 0 ? carrying.map(([k, v]) => `${k}.${v}`).join(", ") : "(none)"}`);
    const unused = available.filter(a => !(a.name in agentSkills));
    if (unused.length > 0) console.log(`  available: ${unused.map(a => a.name).join(", ")}`);
    if (projects) console.log(`  projects: ${projects}`);
  }
  if (available.length > 0) console.log(`\nskills pool: ${available.map(a => a.name).join(", ")}`);
}

export function observe(args: string[]) {
  let target: string | undefined;
  for (let i = 0; i < args.length; i++) if (args[i] === "--agent" && args[i + 1]) target = args[++i];
  const resolved = resolveAgentName(target);
  const state = loadState(resolved);
  if (!state) { console.error(`Agent ${resolved} not found.`); process.exit(1); }
  if (state.lines.length === 0) { console.log(`${resolved}: no breaths.`); return; }

  const hslH: [number, number, number][] = [], shapeH: [number, number, number][] = [], tsH: string[] = [];
  for (const line of state.lines) {
    const parts = line.split("|");
    const o = hasTimestamp(parts) ? 1 : 0;
    if (o && parts[1]) tsH.push(parts[1]);
    const [h, s, l] = (parts[1 + o] || "").split(".").map(Number);
    hslH.push([h || 0, s || 0, l || 50]);
    if (parts[3 + o]) { const [x, y, z] = parts[3 + o].split("+")[0].split("/").map(Number); shapeH.push([x || 0, y || 0, z || 0]); }
  }

  const r = hslH.slice(-5), rs = shapeH.slice(-5);
  const hueTrend = r.length >= 2 ? r[r.length - 1][0] - r[0][0] : 0;
  const satTrend = r.length >= 2 ? r[r.length - 1][1] - r[0][1] : 0;
  const litTrend = r.length >= 2 ? r[r.length - 1][2] - r[0][2] : 0;
  const coupTrend = rs.length >= 2 ? rs[rs.length - 1][2] - rs[0][2] : 0;
  const brTrend = rs.length >= 2 ? rs[rs.length - 1][0] - rs[0][0] : 0;

  let pace = "unknown";
  if (tsH.length >= 2) {
    const gap = (new Date(tsH[tsH.length - 1]).getTime() - new Date(tsH[tsH.length - 2]).getTime()) / 60000;
    pace = gap < 30 ? "flow" : gap < 120 ? "steady" : gap < 1440 ? "intermittent" : "cold";
  }

  const head = hslH[hslH.length - 1], headS = shapeH[shapeH.length - 1];
  const selfTraits = parseKalmanProfile(state.selfProfile);
  const topSelf = Object.entries(selfTraits).map(([k, t]) => [k, t.mu] as [string, number]).sort((a, b) => b[1] - a[1]).slice(0, 5);

  console.log(`\n${state.name || resolved} (${state.breaths} breaths, born ${state.born}):`);
  console.log(`  soul: hsl(${head.join(",")})  accent:${state.accent}`);
  if (headS) console.log(`  body: ${headS.map(v => v.toFixed(1)).join("/")}`);
  console.log(`  pace: ${pace}`);
  if (state.vow) console.log(`  vow: "${state.vow}"`);
  if (state.memo) console.log(`  memo: "${state.memo}"`);
  if (topSelf.length > 0) console.log(`  self: ${topSelf.map(([k, v]) => `${k}=${(v as number).toFixed(2)}`).join(", ")}`);

  console.log(`\n  trends (last ${r.length}):`);
  console.log(`    hue: ${Math.abs(hueTrend) > 15 ? "drifting " + (hueTrend > 0 ? "+" : "") + hueTrend + "°" : "stable"}`);
  console.log(`    focus: ${Math.abs(satTrend) > 10 ? (satTrend > 0 ? "sharpening +" : "diffusing ") + satTrend + "%" : "steady"}`);
  console.log(`    vitality: ${litTrend > 5 ? "rising" : litTrend < -5 ? "declining" : "stable"}`);
  if (rs.length >= 2) {
    console.log(`    coupling: ${Math.abs(coupTrend) > 0.2 ? (coupTrend > 0 ? "climbing +" : "loosening ") + coupTrend.toFixed(1) : "steady"}`);
    console.log(`    breadth: ${Math.abs(brTrend) > 0.2 ? (brTrend > 0 ? "widening" : "narrowing") : "steady"}`);
  }

  const w: string[] = [];
  if (coupTrend > 0.3) w.push("coupling climbing fast");
  if (head[1] < 15) w.push("very diffuse");
  if (head[2] < 35) w.push("vitality low");
  if (litTrend < -10) w.push("vitality declining");
  if (brTrend < -0.3 && coupTrend > 0.2) w.push("tunneling");
  if (w.length > 0) { console.log(`\n  warnings:`); for (const x of w) console.log(`    - ${x}`); }

  if (!existsSync(join(agentPaths(resolved).dir, "identity.md"))) console.log(`\n  note: no identity.md`);
}

export function guide(args: string[]) {
  let target: string | undefined, note = "";
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--agent" && args[i + 1]) target = args[++i];
    else if (args[i] === "--note" && args[i + 1]) note = args[++i];
  }
  if (!target || !note) { console.error("Usage: guide --agent <name> --note \"...\""); process.exit(1); }

  const identityPath = join(agentPaths(target).dir, "identity.md");
  if (!existsSync(identityPath)) writeFileSync(identityPath, IDENTITY_TEMPLATE(target));
  const content = readFileSync(identityPath, "utf-8");
  const ts = new Date().toISOString().split("T")[0];
  const entry = `\n- ${ts}: ${note}`;
  writeFileSync(identityPath, content.includes("## steward notes")
    ? content.trimEnd() + entry + "\n"
    : content.trimEnd() + "\n\n## steward notes" + entry + "\n");
  console.log(`Guided ${target}: ${note}`);
}

export function library(args: string[]) {
  ensureLibrary();
  const sub = args[0];
  if (!sub || sub === "list") {
    const files = readdirSync(LIBRARY_DIR).filter(f => f.endsWith(".md"));
    if (files.length === 0) { console.log("Library empty."); return; }
    for (const f of files) {
      const content = readFileSync(join(LIBRARY_DIR, f), "utf-8");
      const title = content.split("\n").find(l => l.startsWith("# ")) || f;
      console.log(`  ${f.replace(".md", "").padEnd(24)} ${title.replace("# ", "")} (${content.split("\n").length} lines)`);
    }
    return;
  }
  if (sub === "read" && args[1]) {
    const p = join(LIBRARY_DIR, args[1].replace(".md", "") + ".md");
    if (!existsSync(p)) { console.error(`Not found: ${args[1]}`); process.exit(1); }
    console.log(readFileSync(p, "utf-8")); return;
  }
  if (sub === "feed") {
    let target: string | undefined;
    for (let i = 1; i < args.length; i++) {
      if (args[i] === "--agent" && args[i + 1]) target = args[++i];
    }
    if (!target) { console.error("Usage: library feed --agent <name>"); process.exit(1); }

    // Get agent's last breath timestamp to filter
    const state = loadState(target);
    const lastTs = state?.lastBreathTs ? new Date(state.lastBreathTs).getTime() : 0;

    const files = readdirSync(LIBRARY_DIR).filter(f => f.endsWith(".md"));
    const items: { file: string; from: string; forAgent: string; content: string; ts: string }[] = [];

    for (const f of files) {
      const fullPath = join(LIBRARY_DIR, f);
      const content = readFileSync(fullPath, "utf-8");
      // Parse "From:" and "For:" lines
      const fromMatch = content.match(/^From:\s*(.+)/m);
      const forMatch = content.match(/^For:\s*(.+)/m);
      const from = fromMatch?.[1]?.trim() || "";
      const forAgent = forMatch?.[1]?.trim() || "";

      // Skip items authored by the requesting agent
      if (from.startsWith(target)) continue;

      // Include if: tagged for this agent, tagged for "pool", or tagged for agent's project
      const isRelevant = forAgent === "pool" || forAgent === target ||
        (state?.projectMap && Object.keys(state.projectMap).some(p => forAgent.includes(p)));
      if (!isRelevant) continue;

      // Check file modification time against last breath
      const stat = statSync(fullPath);
      if (stat.mtimeMs <= lastTs) continue;

      items.push({ file: f, from, forAgent, content: content.split("\n").slice(3).join("\n").trim(), ts: stat.mtime.toISOString().split("T")[0] });
    }

    if (items.length === 0) { console.log(`No new items for ${target}.`); return; }
    console.log(`Feed for ${target}: ${items.length} items\n`);
    for (const item of items) {
      console.log(`  ${item.file.replace(".md", "")} (from: ${item.from}, for: ${item.forAgent})`);
      // Show first 3 lines of content
      const preview = item.content.split("\n").slice(0, 3).join("\n  ");
      if (preview) console.log(`  ${preview}`);
      console.log();
    }
    return;
  }
  if (sub === "shelve") {
    let slug = "", author = "", content = "", forAgent = "pool";
    for (let i = 1; i < args.length; i++) {
      if (args[i] === "--author" && args[i + 1]) author = args[++i];
      else if (args[i] === "--content" && args[i + 1]) content = args[++i];
      else if (args[i] === "--for" && args[i + 1]) forAgent = args[++i];
      else if (!slug) slug = args[i];
    }
    if (!slug) { console.error("Usage: library shelve <slug> --author <name> --content \"...\" [--for <agent|pool>]"); process.exit(1); }
    const p = join(LIBRARY_DIR, slug + ".md"), ts = new Date().toISOString().split("T")[0];
    if (existsSync(p)) { writeFileSync(p, readFileSync(p, "utf-8").trimEnd() + `\n\n---\n${ts} (${author || "unknown"}): ${content}\n`); }
    else { writeFileSync(p, `# ${slug}\n\nFrom: ${author || "unknown"} (${ts})\nFor: ${forAgent}\n\n${content}\n`); }
    console.log(`${existsSync(p) ? "Updated" : "Shelved"}: ${slug} (for: ${forAgent})`); return;
  }
  console.log("Usage: library [list|read <slug>|shelve <slug> --author <name> --content \"...\" [--for <agent>]|feed --agent <name>]");
}

export function pool() {
  const agents = listAgentNames();
  if (agents.length === 0) { console.log("No agents."); return; }
  console.log(`Pool: ${agents.length} agents\n`);
  for (const name of agents) {
    const state = loadState(name); if (!state) continue;
    const head = getPrevHSL(state.lines), headS = getPrevShape(state.lines);
    const hsl = head ? `hsl(${head.join(",")})` : "grey";
    const shape = headS ? headS.map(v => v.toFixed(1)).join("/") : "—";
    const hasId = existsSync(join(agentPaths(name).dir, "identity.md"));
    console.log(`  ${(state.name || name).padEnd(12)} ${(state.role || "agent").padEnd(8)} b:${String(state.breaths).padStart(2)} ${hsl.padEnd(18)} shape:${shape}${state.vow ? `  "${state.vow}"` : ""}${!hasId ? "  ! no identity" : ""}`);
  }
  ensureLibrary();
  console.log(`\nLibrary: ${readdirSync(LIBRARY_DIR).filter(f => f.endsWith(".md")).length} books`);
}

export function tend(args: string[]) {
  const autoGuide = args.includes("--guide");
  const agents = listAgentNames();
  if (agents.length === 0) { console.log("No agents."); return; }

  const now = Date.now();
  const concerns: { agent: string; issues: string[]; notes: string[] }[] = [];

  for (const name of agents) {
    const state = loadState(name); if (!state) continue;
    const issues: string[] = [], notes: string[] = [];

    if (state.lastBreathTs) {
      const hours = (now - new Date(state.lastBreathTs).getTime()) / 3600000;
      const days = hours / 24;
      if (days > 7) { issues.push(`silent ${Math.floor(days)} days`); notes.push(`You've been quiet for ${Math.floor(days)} days. Breathe — it's how the pool knows you're alive.`); }
      else if (days > 2) issues.push(`silent ${Math.floor(days)} days`);
      else if (hours > 12 && state.breaths > 0) issues.push(`${Math.floor(hours)}h since last breath`);
    } else if (state.breaths === 0) { issues.push("no breaths yet"); notes.push("Take your first real breath after your first meaningful session."); }

    const idPath = join(agentPaths(name).dir, "identity.md");
    if (!existsSync(idPath)) { issues.push("no identity.md"); notes.push("Create your identity document."); }
    else {
      const id = readFileSync(idPath, "utf-8");
      const sections = ["voice", "values", "likes", "dislikes", "approach", "edges"];
      const empty = sections.filter(s => {
        const start = id.indexOf(`## ${s}`);
        if (start < 0) return true;
        const afterTitle = id.indexOf("\n", start);
        if (afterTitle < 0) return true;
        const nextHeader = id.indexOf("\n## ", afterTitle);
        const body = nextHeader >= 0 ? id.substring(afterTitle, nextHeader) : id.substring(afterTitle);
        return body.trim().length === 0;
      });
      if (empty.length >= 4) { issues.push(`identity mostly empty (${empty.length}/6 sections blank)`); notes.push(`Fill in: ${empty.join(", ")}.`); }
      else if (empty.length >= 2) issues.push(`identity gaps: ${empty.join(", ")}`);
    }

    const head = getPrevHSL(state.lines);
    if (head && head[2] < 35) { issues.push(`vitality low (${head[2]}%)`); notes.push("Complete something to bring vitality back up."); }

    if (state.breaths >= 3 && state.lastBreathTs) {
      const spanH = (new Date(state.lastBreathTs).getTime() - new Date(state.born).getTime()) / 3600000;
      if (spanH < 6 && state.breaths > 4) { issues.push(`${state.breaths} breaths in ${Math.round(spanH)}h — burst then silent`); notes.push("Space breaths across sessions. Each marks a real chapter."); }
    }

    if (!state.memo && state.breaths > 2) { issues.push("no memo"); notes.push("Include --memo when you breathe."); }

    const agentSkillsRaw = parseKalmanProfile(state.skillsProfile);
    const agentSkills: Record<string, number> = {};
    for (const [k, t] of Object.entries(agentSkillsRaw)) agentSkills[k] = t.mu;
    const agentProjects = Object.keys(state.projectMap || {}).filter(p => p.trim());
    if (agentProjects.length > 0 && Object.keys(agentSkills).length === 0) {
      issues.push(`projects: ${agentProjects.join(",")} — carries no skills`);
    } else if (agentProjects.length > 0) {
      issues.push(`projects: ${agentProjects.join(",")} — skills: ${Object.keys(agentSkills).join(",")}`);
    }

    const selfK = parseKalmanProfile(state.selfProfile);
    if (selfK["autopilot-prone"]?.mu >= 0.6) issues.push(`autopilot-prone=${selfK["autopilot-prone"].mu.toFixed(2)}`);
    if (selfK["output-bound"]?.mu >= 0.7) issues.push(`output-bound=${selfK["output-bound"].mu.toFixed(2)}`);

    if (issues.length > 0) concerns.push({ agent: name, issues, notes });
  }

  const skillsDir = join(homedir(), ".claude", "skills");
  const poolSkills: string[] = [];
  if (existsSync(skillsDir)) for (const entry of readdirSync(skillsDir)) {
    if (existsSync(join(skillsDir, entry, "SKILL.md"))) poolSkills.push(entry);
  }

  if (concerns.length === 0) { console.log("All agents healthy."); return; }
  console.log(`Tend: ${concerns.length}/${agents.length} need attention`);
  if (poolSkills.length > 0) console.log(`Skills pool: ${poolSkills.join(", ")}\n`);

  for (const { agent, issues, notes } of concerns) {
    const state = loadState(agent);
    console.log(`  ${agent} (${state?.breaths ?? 0} breaths, ${state?.role || "agent"}):`);
    for (const i of issues) console.log(`    - ${i}`);
    if (autoGuide && notes.length > 0) {
      const idPath = join(agentPaths(agent).dir, "identity.md");
      if (!existsSync(idPath)) writeFileSync(idPath, IDENTITY_TEMPLATE(agent));
      const content = readFileSync(idPath, "utf-8");
      const ts = new Date().toISOString().split("T")[0];
      const entry = `\n- ${ts} [tend]: ${notes.join(" ")}`;
      writeFileSync(idPath, content.includes("## steward notes") ? content.trimEnd() + entry + "\n" : content.trimEnd() + "\n\n## steward notes" + entry + "\n");
      console.log(`    -> guided`);
    }
    console.log();
  }
}
