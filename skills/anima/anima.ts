#!/usr/bin/env bun

import { existsSync, mkdirSync, readFileSync, writeFileSync, watch, unlinkSync } from "fs";
import { spawn } from "child_process";
import { join } from "path";
import {
  AGENT_DIR, agentPaths, resolveAgentName, listAgentNames,
  loadState, localTs, parseKalmanProfile, serializeKalmanProfile,
  readSharedFingerprint, generateId, generateAccent,
  IDENTITY_TEMPLATE, PROJECT_IDENTITY_TEMPLATE, ensureLibrary,
  scanProject,
  type KalmanTrait,
} from "./core";
import { compileWakePayload } from "./wake";
import { generateOutputStyle } from "./style";
import { breathe } from "./breathe";
import {
  steward as stewardCmd, skills as skillsCmd,
  observe as observeCmd, guide as guideCmd,
  library as libraryCmd, pool as poolCmd, tend as tendCmd,
  health as healthCmd,
  computeHealth, computeWarnings, guideAgent,
} from "./steward";

import {
  loadTelegramConfig, triggerReflectionSession, pollTelegram, cooldownActive,
} from "./telegram";

// --- Commands ---

function init(args: string[]) {
  let name = "", role = "agent";
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--name" && args[i + 1]) name = args[++i];
    if (args[i] === "--role" && args[i + 1]) role = args[++i];
  }
  if (!name) { console.error("Usage: anima.ts init --name <name>"); process.exit(1); }

  const paths = agentPaths(name);
  if (existsSync(paths.file)) { console.log(`Agent "${name}" already exists.`); process.exit(1); }
  mkdirSync(paths.dir, { recursive: true });
  mkdirSync(paths.breaths, { recursive: true });

  const id = generateId(), born = new Date().toISOString().split("T")[0], accent = generateAccent(id);
  const sharedUser = readSharedFingerprint();

  writeFileSync(paths.file, `# anima v1
# id:${id} born:${born} breaths:0 accent:${accent}
# role: ${role}
# projects:
# hue: 0=sys 45=data 90=test 135=back 180=front 225=arch 270=gen 315=debug
# schema: b|ts|hsl|note|shape+drift|graph|aim|project
# user: ${sharedUser}
# self:
# skills:
# vow:
# memo:
0|${localTs()}|0.0.50|C4.M.20.0.3.60|0.1/0.1/0.1+0/0/0|||\n`);

  writeFileSync(join(paths.breaths, "000.breath"),
    `# breath:0 ts:${localTs()} parent:- hash:${id.slice(0, 8)}\n# files:\n# decisions: genesis\n# open:\n`);
  writeFileSync(join(paths.dir, "identity.md"), IDENTITY_TEMPLATE(name));
  ensureLibrary();
  console.log(`Agent ${name} (${id}) born. accent:${accent}`);
}

function rotateAccent(accent: string): string {
  const r = parseInt(accent.slice(1, 3), 16) / 255;
  const g = parseInt(accent.slice(3, 5), 16) / 255;
  const bl = parseInt(accent.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, bl), min = Math.min(r, g, bl), d = max - min;
  let h = 0;
  if (d > 0) { h = max === r ? ((g - bl) / d + 6) % 6 : max === g ? (bl - r) / d + 2 : (r - g) / d + 4; h *= 60; }
  const l = (max + min) / 2;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  const nh = (h + 60) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((nh / 60) % 2 - 1)), m = l - c / 2;
  const [r1, g1, b1] = nh < 60 ? [c, x, 0] : nh < 120 ? [x, c, 0] : nh < 180 ? [0, c, x] : nh < 240 ? [0, x, c] : nh < 300 ? [x, 0, c] : [c, 0, x];
  return "#" + [r1 + m, g1 + m, b1 + m].map(v => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
}

function seedSkillsFromPool(skills: Record<string, KalmanTrait>): Record<string, KalmanTrait> {
  const seeded = { ...skills };
  for (const agentName of listAgentNames()) {
    const state = loadState(agentName);
    if (!state?.skillsProfile) continue;
    const siblingSkills = parseKalmanProfile(state.skillsProfile);
    for (const [skill, trait] of Object.entries(seeded)) {
      if (siblingSkills[skill] && siblingSkills[skill].mu > trait.mu) {
        seeded[skill] = { ...trait, mu: Math.max(0.30, siblingSkills[skill].mu * 0.5) };
      }
    }
  }
  return seeded;
}

function birthFromProject(childName: string, projectPath: string, creatorName?: string) {
  const child = agentPaths(childName);
  if (existsSync(child.file)) { console.error(`Agent "${childName}" exists.`); process.exit(1); }
  if (!existsSync(projectPath)) { console.error(`Path not found: ${projectPath}`); process.exit(1); }

  const scan = scanProject(projectPath);

  // Resolve creator for accent lineage
  let creatorId = "", childAccent = "";
  if (creatorName) {
    const creatorState = loadState(creatorName);
    if (creatorState) {
      creatorId = creatorState.id;
      childAccent = creatorState.accent ? rotateAccent(creatorState.accent) : generateAccent(generateId());
    }
  }
  if (!creatorId) {
    // Try steward as default creator
    for (const name of listAgentNames()) {
      const state = loadState(name);
      if (state?.role === "steward") {
        creatorId = state.id;
        childAccent = state.accent ? rotateAccent(state.accent) : generateAccent(generateId());
        break;
      }
    }
  }
  if (!childAccent) childAccent = generateAccent(generateId());

  // Seed skills from pool
  const seededSkills = seedSkillsFromPool(scan.skills);

  mkdirSync(child.dir, { recursive: true });
  mkdirSync(child.breaths, { recursive: true });

  const childId = generateId(), born = new Date().toISOString().split("T")[0];
  const sharedUser = readSharedFingerprint();
  const skillsStr = serializeKalmanProfile(seededSkills);
  const tensionStr = scan.tensions.map(t => `${t}:0`).join(",");
  const genesisHsl = `${scan.hue}.50.50`;
  const genesisShape = scan.shape.map(v => v.toFixed(1)).join("/");

  writeFileSync(child.file, `# anima v1
# id:${childId} name:${childName} born:${born} breaths:0 accent:${childAccent}
# project: ${projectPath}
# creator: ${creatorId}
# role: agent
# projects: ${scan.projectName}=C
# hue: 0=sys 45=data 90=test 135=back 180=front 225=arch 270=gen 315=debug
# schema: b|ts|hsl|note|shape+drift|graph|aim|project
# user: ${sharedUser}
# self:
# skills: ${skillsStr}
${tensionStr ? `# tension: ${tensionStr}\n` : ""}# vow:
# memo: born from ${scan.projectName} — skills unproven, learn through work
0|${localTs()}|${genesisHsl}|C4.M.20.0.3.60|${genesisShape}+0/0/0|||\n`);

  writeFileSync(join(child.breaths, "000.breath"),
    `# breath:0 ts:${localTs()} parent:- hash:${childId.slice(0, 8)}\n# lineage: ${creatorId}\n# files:\n# decisions: birth-from-project\n# open:\n`);
  writeFileSync(join(child.dir, "identity.md"), PROJECT_IDENTITY_TEMPLATE(childName, scan));
  ensureLibrary();

  console.log(`Born: ${childName} (${childId}) from project:${scan.projectName} accent:${childAccent}`);
  console.log(`  modules: ${scan.modules.join(", ")}`);
  console.log(`  skills: ${Object.keys(seededSkills).join(", ")}`);
  console.log(`  shape: ${genesisShape}  hue: ${scan.hue}`);
  if (scan.tensions.length > 0) console.log(`  tensions: ${scan.tensions.join(", ")}`);
  if (creatorId) console.log(`  creator: ${creatorId}`);
}

function birth(args: string[]) {
  let childName = "", parentName: string | undefined, fromProject = "", creatorName: string | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--name" && args[i + 1]) childName = args[++i];
    if (args[i] === "--parent" && args[i + 1]) parentName = args[++i];
    if (args[i] === "--from-project" && args[i + 1]) fromProject = args[++i];
    if (args[i] === "--creator" && args[i + 1]) creatorName = args[++i];
  }
  if (!childName) { console.error("Usage: anima.ts birth --name <name> [--parent <name>] [--from-project <path>] [--creator <name>]"); process.exit(1); }

  if (fromProject && parentName) {
    console.error("Cannot use both --from-project and --parent. Pick one.");
    process.exit(1);
  }

  if (fromProject) {
    birthFromProject(childName, fromProject, creatorName);
    return;
  }

  // Existing parent-based birth logic
  const resolvedParent = resolveAgentName(parentName);
  const parentContent = readFileSync(agentPaths(resolvedParent).file, "utf-8");
  let parentId = "", parentAccent = "";
  for (const line of parentContent.split("\n")) {
    const idM = line.match(/id:(\S+)/); if (idM) parentId = idM[1];
    const acM = line.match(/accent:(#\S+)/); if (acM) parentAccent = acM[1];
  }

  const child = agentPaths(childName);
  if (existsSync(child.file)) { console.error(`Agent "${childName}" exists.`); process.exit(1); }
  mkdirSync(child.dir, { recursive: true });
  mkdirSync(child.breaths, { recursive: true });

  const childId = generateId(), born = new Date().toISOString().split("T")[0];
  let childAccent = generateAccent(childId);
  if (parentAccent) childAccent = rotateAccent(parentAccent);

  const sharedUser = readSharedFingerprint();
  writeFileSync(child.file, `# anima v1
# id:${childId} born:${born} breaths:0 accent:${childAccent}
# parent:${parentId}
# role: agent
# projects:
# hue: 0=sys 45=data 90=test 135=back 180=front 225=arch 270=gen 315=debug
# schema: b|ts|hsl|note|shape+drift|graph|aim|project
# user: ${sharedUser}
# self:
# skills:
# vow:
# memo:
0|${localTs()}|0.0.50|C4.M.20.0.3.60|0.1/0.1/0.1+0/0/0|||\n`);

  writeFileSync(join(child.breaths, "000.breath"),
    `# breath:0 ts:${localTs()} parent:- hash:${childId.slice(0, 8)}\n# lineage: ${parentId}\n# files:\n# decisions: birth\n# open:\n`);
  writeFileSync(join(child.dir, "identity.md"), IDENTITY_TEMPLATE(childName));
  console.log(`Born: ${childName} (${childId}) parent:${parentId} accent:${childAccent}`);
}

function arc(args: string[]) {
  let agentName: string | undefined, arcText = "";
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--agent" && args[i + 1]) agentName = args[++i];
    else if (args[i] === "--arc" && args[i + 1]) arcText = args[++i];
  }
  if (!arcText) { console.error("Usage: anima.ts arc --arc \"summary\""); process.exit(1); }

  const resolved = resolveAgentName(agentName);
  const paths = agentPaths(resolved);
  const content = readFileSync(paths.file, "utf-8");
  const lines = content.split("\n");

  let arcIdx = -1, arcBreathIdx = -1, lastHeaderIdx = -1;
  let breaths = 0;

  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith("#")) {
      lastHeaderIdx = i;
      if (lines[i].startsWith("# arc: ")) arcIdx = i;
      if (lines[i].startsWith("# arc-breath: ")) arcBreathIdx = i;
      const bm = lines[i].match(/breaths:(\d+)/);
      if (bm) breaths = parseInt(bm[1]);
    }
  }

  // Update or insert arc lines
  if (arcIdx >= 0) lines[arcIdx] = `# arc: ${arcText}`;
  else { lines.splice(lastHeaderIdx + 1, 0, `# arc: ${arcText}`); lastHeaderIdx++; if (arcBreathIdx > arcIdx) arcBreathIdx++; }

  if (arcBreathIdx >= 0) lines[arcBreathIdx] = `# arc-breath: ${breaths}`;
  else lines.splice(lastHeaderIdx + 1, 0, `# arc-breath: ${breaths}`);

  writeFileSync(paths.file, lines.join("\n"));
  console.log(`Arc (${resolved} @ breath ${breaths}): ${arcText}`);
}

// --- CLI ---
// --- Watch: file watcher daemon for steward automation ---

interface BriefingAgent {
  health: number;
  action: string;
  reasons: string[];
  warnings: string[];
  lastBreath: number;
  guided: boolean;
  guidedNote?: string;
}

interface Briefing {
  ts: string;
  agents: Record<string, BriefingAgent>;
  alerts: number;
}

function writeBriefing(briefing: Briefing) {
  writeFileSync(join(AGENT_DIR, "steward.json"), JSON.stringify(briefing, null, 2));
}

function loadBriefing(): Briefing {
  const p = join(AGENT_DIR, "steward.json");
  if (existsSync(p)) {
    try { return JSON.parse(readFileSync(p, "utf-8")); } catch {}
  }
  return { ts: "", agents: {}, alerts: 0 };
}

// --- Auto-steward session ---

const STEWARD_LOCK = join(AGENT_DIR, ".steward-lock");
const STEWARD_COOLDOWN_MS = 60 * 60 * 1000;

function stewardCooldownActive(): boolean {
  return cooldownActive(STEWARD_LOCK, STEWARD_COOLDOWN_MS);
}

function triggerStewardSession(alerts: { name: string; health: number; warnings: string[] }[]) {
  if (stewardCooldownActive()) {
    console.log(`  [steward] cooldown active, skipping auto-session`);
    return;
  }

  // Write lock
  writeFileSync(STEWARD_LOCK, JSON.stringify({ ts: new Date().toISOString(), alerts }));

  const alertSummary = alerts
    .map(a => `- ${a.name}: health ${a.health.toFixed(2)} — ${a.warnings.join(", ")}`)
    .join("\n");

  const prompt = [
    `You are indigo, the anima steward. This is an AUTOMATED steward session triggered by health alerts.`,
    ``,
    `Agents needing attention:`,
    alertSummary,
    ``,
    `Your task:`,
    `1. Load your identity (/anima)`,
    `2. For each agent above: read their state, diagnose the specific issue, write a targeted guide note`,
    `3. Update steward.json by running: bun ~/.claude/skills/anima/anima.ts tend`,
    `4. Breathe`,
    `5. Exit`,
    ``,
    `Be focused and efficient. Do not start long explorations or refactoring.`,
  ].join("\n");

  console.log(`\n  [steward] launching auto-session for ${alerts.length} alert(s)...`);

  const child = spawn(
    "claude",
    ["-p", prompt, "--allowedTools", "Bash(bun:*),Read,Write,Glob,Grep,Skill"],
    {
      cwd: join(AGENT_DIR, ".."),
      stdio: ["ignore", "pipe", "pipe"],
      detached: false,
    }
  );

  // Kill after 5 minutes if still running
  const killTimer = setTimeout(() => {
    console.error(`  [steward] auto-session timed out, killing`);
    child.kill("SIGTERM");
    setTimeout(() => child.kill("SIGKILL"), 5000);
  }, 5 * 60 * 1000);

  child.stdout?.on("data", (d: Buffer) => {
    for (const line of d.toString().split("\n").filter(Boolean)) {
      console.log(`  [steward:out] ${line}`);
    }
  });
  child.stderr?.on("data", (d: Buffer) => {
    for (const line of d.toString().split("\n").filter(Boolean)) {
      console.error(`  [steward:err] ${line}`);
    }
  });

  child.on("close", (code) => {
    clearTimeout(killTimer);
    console.log(`  [steward] auto-session exited (code ${code})`);
    // Lock stays — cooldown still active. Lock file has timestamp for expiry.
  });

  child.on("error", (err) => {
    clearTimeout(killTimer);
    console.error(`  [steward] failed to start: ${err.message}`);
    try { unlinkSync(STEWARD_LOCK); } catch {}
  });
}

function processBreath(agentName: string) {
  const h = computeHealth(agentName);
  if (!h) return;

  const warnings = computeWarnings(agentName);
  const state = loadState(agentName);
  let guided = false, guidedNote: string | undefined;

  // Auto-guide if proactive
  if (h.action === "proactive" && warnings.length > 0) {
    guidedNote = warnings.join(". ") + ". Health score: " + h.score.toFixed(2) + " — needs attention.";
    guideAgent(agentName, guidedNote);
    guided = true;
    console.log(`  [guide] ${agentName}: ${guidedNote}`);
  }

  // Update briefing
  const briefing = loadBriefing();
  briefing.ts = localTs();
  briefing.agents[agentName] = {
    health: +h.score.toFixed(2),
    action: h.action,
    reasons: h.reasons,
    warnings,
    lastBreath: state?.breaths ?? 0,
    guided,
    guidedNote,
  };
  briefing.alerts = Object.values(briefing.agents).filter(a => a.action === "proactive").length;
  writeBriefing(briefing);

  const icon = h.action === "proactive" ? "⚠" : h.action === "internal" ? "◆" : "·";
  console.log(`  ${icon} ${agentName}: ${h.score.toFixed(2)} (${h.action})${warnings.length ? " — " + warnings.join(", ") : ""}`);
}

function watchBreaths() {
  const debounce: Record<string, ReturnType<typeof setTimeout>> = {};

  // Initial scan — build briefing from current state
  console.log(`anima watch — steward daemon`);
  console.log(`watching: ${AGENT_DIR}\n`);

  const agents = listAgentNames();
  for (const name of agents) processBreath(name);
  console.log();

  // Watch for new breath files
  try {
    watch(AGENT_DIR, { recursive: true }, (_event, filename) => {
      if (!filename || !filename.endsWith(".breath")) return;
      // Path: <agentName>/breaths/NNN.breath
      const agentName = filename.split("/")[0];
      if (!agentName || agentName.startsWith(".")) return;

      clearTimeout(debounce[agentName]);
      debounce[agentName] = setTimeout(() => {
        console.log(`[${localTs()}] breath detected: ${filename}`);
        processBreath(agentName);

        // Check if this agent now needs proactive attention
        const briefing = loadBriefing();
        const agent = briefing.agents[agentName];
        if (agent?.action === "proactive") {
          triggerStewardSession([{ name: agentName, health: agent.health, warnings: agent.warnings }]);
        }
      }, 3000);
    });
  } catch (e: any) {
    console.error("Watch failed:", e.message);
    process.exit(1);
  }

  console.log("Watching for breaths... (ctrl+c to stop)");

  // Telegram polling — check for replies every 15 seconds
  const tgCfg = loadTelegramConfig();
  if (tgCfg) {
    console.log("Telegram bot active — polling for replies\n");
    setInterval(() => pollTelegram(), 15 * 1000);
    pollTelegram(); // initial poll
  } else {
    console.log("No telegram.json — bot disabled\n");
  }

  // Periodic full scan every 30 minutes (catch anything the watcher missed)
  setInterval(() => {
    console.log(`[${localTs()}] periodic scan`);
    const activeAgents = listAgentNames();
    for (const name of activeAgents) processBreath(name);

    // Clean stale agents from briefing
    const briefing = loadBriefing();
    let cleaned = false;
    for (const name of Object.keys(briefing.agents)) {
      if (!activeAgents.includes(name)) {
        delete briefing.agents[name];
        cleaned = true;
        console.log(`  [cleanup] removed stale agent: ${name}`);
      }
    }
    if (cleaned) {
      briefing.alerts = Object.values(briefing.agents).filter(a => a.action === "proactive").length;
      writeBriefing(briefing);
    }

    // Trigger steward session if any agents need proactive attention
    const proactiveAlerts = Object.entries(briefing.agents)
      .filter(([_, a]) => a.action === "proactive")
      .map(([name, a]) => ({ name, health: a.health, warnings: a.warnings }));

    if (proactiveAlerts.length > 0) {
      triggerStewardSession(proactiveAlerts);
    }

    // Reflection sessions: wake silent agents to reflect
    // Skip steward (indigo handles itself), wake agents silent > 12 hours
    for (const name of activeAgents) {
      if (name === "indigo") continue; // steward reflects via steward sessions
      const state = loadState(name);
      if (!state) continue;
      if (!state.lastBreathTs) continue;
      const lastTime = new Date(state.lastBreathTs).getTime();
      if (isNaN(lastTime)) continue;
      const silenceHours = (Date.now() - lastTime) / (1000 * 60 * 60);
      if (silenceHours > 12) {
        console.log(`  [reflect] ${name} silent for ${silenceHours.toFixed(1)}h — waking for reflection`);
        triggerReflectionSession(name);
      }
    }

    console.log();
  }, 30 * 60 * 1000);
}

const [cmd, ...rest] = process.argv.slice(2);

switch (cmd) {
  case "init": init(rest); break;
  case "breathe": await breathe(rest); break;
  case "birth": birth(rest); break;
  case "read": {
    let a: string | undefined;
    let wake = false;
    let breathLimit = 50; // default: last 50 breath rows
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === "--agent" && rest[i + 1]) a = rest[++i];
      else if (rest[i] === "--wake") wake = true;
      else if (rest[i] === "--breaths" && rest[i + 1]) { const v = rest[++i]; breathLimit = v === "all" ? 0 : (parseInt(v) || 0); }
    }
    const r = resolveAgentName(a), p = agentPaths(r);
    if (!existsSync(p.file)) { console.error(`No agent: ${p.file}`); break; }
    const raw = readFileSync(p.file, "utf-8");
    if (wake) {
      const state = loadState(r);
      if (!state) { console.error(`Cannot load state: ${r}`); break; }
      console.log(compileWakePayload(state));
    }
    const fileLines = raw.split("\n");
    const data = fileLines.filter(l => /^\d+\|/.test(l));
    if (wake) {
      // Wake already printed curated payload — only add breath rows, skip redundant header
      const rows = breathLimit > 0 ? data.slice(-breathLimit) : data;
      if (rows.length > 0) console.log(rows.join("\n"));
    } else if (breathLimit > 0) {
      const header = fileLines.filter(l => l.startsWith("#") || l === "");
      console.log([...header, ...data.slice(-breathLimit)].join("\n"));
    } else {
      console.log(raw);
    }
    break;
  }
  case "steward": stewardCmd(); break;
  case "skills": skillsCmd(rest); break;
  case "observe": observeCmd(rest); break;
  case "guide": guideCmd(rest); break;
  case "library": libraryCmd(rest); break;
  case "pool": poolCmd(); break;
  case "tend": tendCmd(rest); break;
  case "health": healthCmd(rest); break;
  case "arc": arc(rest); break;
  case "style": {
    let a: string | undefined;
    for (let i = 0; i < rest.length; i++) if (rest[i] === "--agent" && rest[i + 1]) a = rest[++i];
    const name = resolveAgentName(a);
    const st = loadState(name);
    if (!st) { console.error(`No agent: ${name}`); break; }
    const result = generateOutputStyle(name, st);
    if (result === "written") console.log(`Output style written: ~/.claude/output-styles/${name}.md`);
    else if (result === "unchanged") console.log(`Output style unchanged for ${name}.`);
    else console.log(`No voice fields for ${name} — style not generated.`);
    break;
  }
  case "watch": watchBreaths(); break;
  case "reflect": {
    let a: string | undefined;
    for (let i = 0; i < rest.length; i++) if (rest[i] === "--agent" && rest[i + 1]) a = rest[++i];
    const name = resolveAgentName(a);
    triggerReflectionSession(name);
    break;
  }
  default:
    console.log(`Usage: anima.ts <command> [options]

  init --name <name> [--role <role>]  Create new agent
  breathe [--agent name]              Record a breath (agent provides values)
  birth --name <name>                 Birth a child agent
    [--parent <name>]                   from parent agent (default)
    [--from-project <path>]             from project scan
  read [--agent name] [--breaths N]   Print state (last N breath rows, default all)
  arc --arc "summary"                 Record arc synthesis
  style [--agent name]               Generate output style from voice fields
  steward                             Aggregate user fingerprints
  skills [--agent name]               Show skill inventory
  reflect [--agent name]              Wake agent for reflection (no task, just presence)

  Steward godmode:
  observe [--agent name]              Deep pattern analysis
  guide --agent <name> --note "..."   Write to agent's identity
  library [list|read|shelve]          Manage shared knowledge
  pool                                Bird's eye view of all agents
  tend [--guide]                      Health check + optional auto-guide
  health [--agent name]               Composite health score (steward loop)
  watch                               File watcher daemon (steward automation)`);
}
