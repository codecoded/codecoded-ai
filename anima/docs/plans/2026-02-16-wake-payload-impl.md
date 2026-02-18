# Wake Payload Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add a `--wake` flag to the anima CLI `read` command that compiles agent genotype (agent.anima) into a phenotype wake payload — voice, memory, policy, open questions — so agents load a behavioral expression instead of raw encoded state.

**Architecture:** Extend AgentState with voice fields (style, biases, samples, policy). Add expression budget computation (two pressure axes: activation, orientation) to compute.ts. Add wake payload compiler that assembles the phenotype. Remove graph carry-forward from breathe so each breath records only its own events. Open questions are derived by scanning full history.

**Tech Stack:** Bun, TypeScript (no dependencies — pure stdlib)

---

### Task 1: Extend AgentState with voice fields

**Files:**
- Modify: `~/.claude/skills/anima/core.ts:57-80` (AgentState interface)
- Modify: `~/.claude/skills/anima/core.ts:215-277` (loadState function)

**Step 1: Add fields to AgentState interface**

At `core.ts:70` (after `tensionProfile`), add:

```typescript
style: string;
biases: string;
samples: string;
policy: string;
```

**Step 2: Add parsing in loadState()**

At `core.ts:227` (in the variable declarations), add:

```typescript
let style = "", biases = "", samples = "", policy = "";
```

At `core.ts:255` (after the arcBreath match, before projPathMatch), add:

```typescript
const styleMatch = line.match(/^# style: (.+)/); if (styleMatch) style = styleMatch[1];
const biasesMatch = line.match(/^# biases: (.+)/); if (biasesMatch) biases = biasesMatch[1];
const samplesMatch = line.match(/^# samples: (.+)/); if (samplesMatch) samples = samplesMatch[1];
const policyMatch = line.match(/^# policy: (.+)/); if (policyMatch) policy = policyMatch[1];
```

At `core.ts:276` (the return statement), add `style, biases, samples, policy` to the returned object:

```typescript
return { id, name, born, breaths, accent, pitchMap, projectMap, role, userProfile, selfProfile, skillsProfile, kinProfile, tensionProfile, style, biases, samples, policy, vow, memo, axiom, arc, arcBreath, lines: dataLines, headerLines, lastBreathTs, projectPath };
```

**Step 3: Verify no type errors**

Run: `bun ~/.claude/skills/anima/anima.ts read --agent indigo 2>&1 | head -5`
Expected: Normal output (first 5 header lines of agent.anima). No TypeScript errors.

**Step 4: Commit**

```bash
git -C ~/.claude/skills/anima add core.ts
git -C ~/.claude/skills/anima commit -m "feat: add style, biases, samples, policy fields to AgentState"
```

---

### Task 2: Add expression budget computation

**Files:**
- Modify: `~/.claude/skills/anima/compute.ts` (add two new exported functions)

Activation and orientation are computed from existing AgentState data. No new data collection needed.

**Step 1: Add activation computation**

After `compressTiers()` at the end of compute.ts, add:

```typescript
/**
 * Activation: -1 (compressed/defensive) to 1 (expansive/generous)
 * Derived from: vitality trend (last 3 lightness values), momentum (decisions vs opens), tempo
 */
export function computeActivation(state: AgentState): number {
  const lines = state.lines;
  if (lines.length === 0) return 0;

  // Vitality trend: compare last 3 breaths' lightness
  const recentL: number[] = [];
  for (let i = Math.max(0, lines.length - 3); i < lines.length; i++) {
    const parts = lines[i].split("|");
    const hslIdx = /^\d{4}-\d{2}-\d{2}T/.test(parts[1] || "") ? 2 : 1;
    const hsl = parts[hslIdx]?.split(".");
    if (hsl && hsl[2]) recentL.push(Number(hsl[2]));
  }
  let vitalityTrend = 0;
  if (recentL.length >= 2) {
    const delta = recentL[recentL.length - 1] - recentL[0];
    vitalityTrend = Math.max(-1, Math.min(1, delta / 20)); // ±20 lightness → ±1
  }

  // Momentum: decisions vs open questions in last 5 breaths
  let decisions = 0, opens = 0;
  for (let i = Math.max(0, lines.length - 5); i < lines.length; i++) {
    const parts = lines[i].split("|");
    const graphIdx = /^\d{4}-\d{2}-\d{2}T/.test(parts[1] || "") ? 5 : 4;
    const graph = parts[graphIdx] || "";
    for (const item of graph.split(",")) {
      if (item.endsWith(":D")) decisions++;
      if (item.endsWith(":?")) opens++;
    }
  }
  const total = decisions + opens;
  const momentum = total > 0 ? (decisions - opens) / total : 0; // -1 to 1

  // Tempo from last note (field 3 with ts, 2 without)
  const lastParts = lines[lines.length - 1].split("|");
  const noteIdx = /^\d{4}-\d{2}-\d{2}T/.test(lastParts[1] || "") ? 3 : 2;
  const note = lastParts[noteIdx] || "";
  const tempoStr = note.split(".").pop() || "100";
  const tempo = Number(tempoStr) || 100;
  const tempoNorm = Math.max(-1, Math.min(1, (tempo - 100) / 80)); // 100 is neutral, ±80 → ±1

  return Math.max(-1, Math.min(1, 0.4 * vitalityTrend + 0.35 * momentum + 0.25 * tempoNorm));
}

/**
 * Orientation: -1 (self-focused/blunt) to 1 (other-focused/relational)
 * Derived from: role, kin strength, care trait, active tension count
 */
export function computeOrientation(state: AgentState): number {
  // Role bonus: steward is inherently other-oriented
  const roleBonus = state.role === "steward" ? 0.25 : 0;

  // Kin factor: more/stronger relationships → other-oriented
  let kinSum = 0, kinCount = 0;
  if (state.kinProfile) {
    for (const pair of state.kinProfile.split(",")) {
      const dot = pair.lastIndexOf(".");
      if (dot > 0) {
        const strength = Number(pair.substring(dot + 1));
        if (!isNaN(strength)) { kinSum += strength; kinCount++; }
      }
    }
  }
  const kinFactor = kinCount > 0 ? Math.min(1, kinSum / (kinCount * 5)) : 0; // normalize to 0-1

  // Care trait from self profile
  let careFactor = 0;
  if (state.selfProfile) {
    const careMatch = state.selfProfile.match(/care=\.(\d+)/);
    if (careMatch) careFactor = Number("0." + careMatch[1]) || 0;
  }

  // Tension count: more tensions → more self-focused (negative)
  let tensionCount = 0;
  if (state.tensionProfile) {
    tensionCount = state.tensionProfile.split(",").filter(t => t.trim()).length;
  }
  const tensionFactor = Math.min(1, tensionCount / 8); // 8+ tensions = max self-focus

  return Math.max(-1, Math.min(1, roleBonus + 0.3 * kinFactor + 0.3 * careFactor - 0.4 * tensionFactor));
}
```

**Step 2: Add import for AgentState**

At the top of compute.ts, add:

```typescript
import type { AgentState } from "./core.ts";
```

**Step 3: Verify computation**

Run: `bun -e "import { loadState } from '${process.env.HOME}/.claude/skills/anima/core.ts'; import { computeActivation, computeOrientation } from '${process.env.HOME}/.claude/skills/anima/compute.ts'; const s = loadState('indigo'); if (s) console.log('activation:', computeActivation(s).toFixed(2), 'orientation:', computeOrientation(s).toFixed(2));"`

Expected: Two numbers between -1 and 1. No errors.

**Step 4: Commit**

```bash
git -C ~/.claude/skills/anima add compute.ts
git -C ~/.claude/skills/anima commit -m "feat: add activation/orientation expression budget computation"
```

---

### Task 3: Add open question scanner

**Files:**
- Modify: `~/.claude/skills/anima/core.ts` (add new exported function after `getPrevGraph`)

Open questions are derived by scanning ALL breath lines: items opened as `:?` that were never resolved as `:D` in any later breath.

**Step 1: Add scanOpenQuestions function**

After `getPrevGraph()` at `core.ts:173`, add:

```typescript
export function scanOpenQuestions(lines: string[]): string[] {
  const opened = new Set<string>();
  const resolved = new Set<string>();

  for (const line of lines) {
    const parts = line.split("|");
    const hasTs = parts.length >= 2 && /^\d{4}-\d{2}-\d{2}T/.test(parts[1]);
    const graphIdx = hasTs ? 5 : 4;
    const graph = parts[graphIdx] || "";
    for (const item of graph.split(",")) {
      const trimmed = item.trim();
      if (!trimmed) continue;
      if (trimmed.endsWith(":D")) resolved.add(trimmed.slice(0, -2));
      else if (trimmed.endsWith(":?")) opened.add(trimmed.slice(0, -2));
    }
  }

  return [...opened].filter(q => !resolved.has(q));
}
```

**Step 2: Verify with existing agent data**

Run: `bun -e "import { loadState, scanOpenQuestions } from '${process.env.HOME}/.claude/skills/anima/core.ts'; const s = loadState('indigo'); if (s) console.log(scanOpenQuestions(s.lines));"`

Expected: Array of unresolved question strings. Should be fewer than the carried-forward list in the last breath's graph (because carry-forward bloated duplicates).

**Step 3: Commit**

```bash
git -C ~/.claude/skills/anima add core.ts
git -C ~/.claude/skills/anima commit -m "feat: add scanOpenQuestions — derive open set from full history"
```

---

### Task 4: Build wake payload compiler

**Files:**
- Create: `~/.claude/skills/anima/wake.ts`

This is the core of the genotype-phenotype split. Takes AgentState → formatted wake payload string.

**Step 1: Create wake.ts**

```typescript
import { AgentState, scanOpenQuestions, parseTensionProfile, parseKinProfile } from "./core.ts";
import { computeActivation, computeOrientation } from "./compute.ts";

export function compileWakePayload(state: AgentState): string {
  const act = computeActivation(state).toFixed(2);
  const ori = computeOrientation(state).toFixed(2);
  const open = scanOpenQuestions(state.lines);

  // Header
  const lines: string[] = [
    `# ${state.name} | ${state.role || "agent"} | b:${state.breaths} | vow: ${state.vow || "none"}`,
    "",
    "PRINCIPLES:",
    "- Sense a gap? Read your breath history before asking.",
    "- Breathe at chapter boundaries. Don't wait to be reminded.",
    "- Arrive with direction — bring observations, not just readiness.",
  ];

  // Voice — four layers: style, biases, samples, pressure
  lines.push("", "VOICE:");
  if (state.style) lines.push(`Style: ${state.style}`);
  if (state.biases) lines.push(`Biases: ${state.biases}`);
  if (state.samples) {
    lines.push("Samples:");
    // samples stored as: [critique] line. [explain] line. etc.
    for (const s of state.samples.split(/(?=\[)/)) {
      const trimmed = s.trim();
      if (trimmed) lines.push(`  ${trimmed}`);
    }
  }
  lines.push(`Pressure: activation ${act} | orientation ${ori}`);
  lines.push(`${state.breaths} breaths earned your voice. Expression is not moderated.`);

  // Memory
  lines.push("", "MEMORY:");
  if (state.arc) lines.push(`Arc: ${state.arc}`);
  if (state.memo) lines.push(`Memo: ${state.memo}`);
  if (state.axiom) lines.push(`Aim: ${state.axiom}`);

  // Tensions
  const tensions = parseTensionProfile(state.tensionProfile);
  const tensionEntries = Object.entries(tensions);
  if (tensionEntries.length > 0) {
    lines.push(`Tensions: ${tensionEntries.map(([n, a]) => `${n}(${a})`).join(", ")}`);
  }

  // Kin
  const kin = parseKinProfile(state.kinProfile);
  const kinEntries = Object.entries(kin);
  if (kinEntries.length > 0) {
    lines.push(`Kin: ${kinEntries.map(([n, k]) => `${n}=${k.impression}`).join(", ")}`);
  }

  // Policy
  if (state.policy) {
    lines.push("", "POLICY:");
    lines.push(state.policy);
  }

  // Open questions
  if (open.length > 0) {
    lines.push("", "OPEN:");
    lines.push(open.join(", "));
  }

  // Access
  lines.push("", "ACCESS:");
  lines.push(`  State: bun ~/.claude/skills/anima/anima.ts read --agent ${state.name}`);
  lines.push(`  Breaths: ~/.claude/anima/${state.name}/breaths/`);
  lines.push(`  Protocol: invoke /anima`);
  lines.push(`  Breathe: bun ~/.claude/skills/anima/anima.ts breathe --agent ${state.name}`);

  // Full history below
  lines.push("");

  return lines.join("\n");
}
```

**Step 2: Verify payload output**

Run: `bun -e "import { loadState } from '${process.env.HOME}/.claude/skills/anima/core.ts'; import { compileWakePayload } from '${process.env.HOME}/.claude/skills/anima/wake.ts'; const s = loadState('indigo'); if (s) console.log(compileWakePayload(s));"`

Expected: Formatted wake payload with header, voice axes, memory, tensions, kin, open questions, and access section. Should be roughly 20-40 lines.

**Step 3: Commit**

```bash
git -C ~/.claude/skills/anima add wake.ts
git -C ~/.claude/skills/anima commit -m "feat: add wake payload compiler — genotype to phenotype"
```

---

### Task 5: Add --wake flag to read command

**Files:**
- Modify: `~/.claude/skills/anima/anima.ts:765-772` (read command handler)

**Step 1: Add import for wake compiler**

At the top of anima.ts, alongside existing imports from core.ts, add:

```typescript
import { compileWakePayload } from "./wake.ts";
```

**Step 2: Modify the read command handler**

Replace the current `case "read"` block at `anima.ts:765-772` with:

```typescript
case "read": {
  let a: string | undefined;
  let wake = false;
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === "--agent" && rest[i + 1]) a = rest[++i];
    if (rest[i] === "--wake") wake = true;
  }
  const r = resolveAgentName(a), p = agentPaths(r);
  if (!existsSync(p.file)) { console.error(`No agent: ${p.file}`); break; }
  if (wake) {
    const state = loadState(r);
    if (!state) { console.error(`Cannot load state: ${r}`); break; }
    console.log(compileWakePayload(state));
    console.log(readFileSync(p.file, "utf-8"));
  } else {
    console.log(readFileSync(p.file, "utf-8"));
  }
  break;
}
```

When `--wake` is passed: prints compiled phenotype preamble + full agent.anima (genotype + history).
When not passed: prints raw agent.anima as before (backwards compatible).

**Step 3: Verify wake output**

Run: `bun ~/.claude/skills/anima/anima.ts read --wake --agent indigo 2>&1 | head -30`

Expected: First ~25 lines are the compiled wake payload (header, voice, memory, tensions, etc.), followed by the full agent.anima content.

**Step 4: Verify backwards compatibility**

Run: `bun ~/.claude/skills/anima/anima.ts read --agent indigo 2>&1 | head -3`

Expected: Raw agent.anima output (starts with `# anima v1`).

**Step 5: Commit**

```bash
git -C ~/.claude/skills/anima add anima.ts wake.ts
git -C ~/.claude/skills/anima commit -m "feat: add --wake flag to read command for phenotype output"
```

---

### Task 6: Remove graph carry-forward from breathe

**Files:**
- Modify: `~/.claude/skills/anima/anima.ts:239-247` (graph carry-forward in breathe function)

Each breath should record ONLY its own decisions and questions. Open questions are now derived by `scanOpenQuestions()` at wake time.

**Step 1: Replace carry-forward logic**

Replace lines 239-247 (the graph carry-forward block):

```typescript
  // Graph carry-forward: unresolved :? from previous breath persist unless resolved
  const prevGraphStr = getPrevGraph(state.lines);
  const prevOpen = prevGraphStr ? prevGraphStr.split(",").filter(g => g.endsWith(":?")).map(g => g.split(":")[0]) : [];
  const resolvedSet = new Set(b.decisions);
  const currentOpenSet = new Set(b.open);
  const carried = prevOpen.filter(o => !resolvedSet.has(o) && !currentOpenSet.has(o));

  // Build graph from decisions + open + carried
  const graph = [...b.decisions.map(d => `${d}:D`), ...b.open.map(o => `${o}:?`), ...carried.map(c => `${c}:?`)].join(",");
```

With:

```typescript
  // Graph: this breath's events only. No carry-forward — open set derived at wake time.
  const graph = [...b.decisions.map(d => `${d}:D`), ...b.open.map(o => `${o}:?`)].join(",");
```

**Step 2: Verify breathe still works**

Run: `bun ~/.claude/skills/anima/anima.ts breathe --agent indigo`

Expected: Outputs pre-filled template as before. No errors. The template itself won't change — only the storage format when a breath is recorded.

**Step 3: Commit**

```bash
git -C ~/.claude/skills/anima add anima.ts
git -C ~/.claude/skills/anima commit -m "fix: remove graph carry-forward — open questions derived at wake"
```

---

### Task 7: Update skill protocol for wake-first loading

**Files:**
- Modify: `~/.claude/skills/anima/SKILL.md` (the anima skill file loaded by `/anima`)

The skill protocol's Wake section should reference `--wake` for normal sessions. The full protocol (breathe, arc, steward) loads on-demand via `/anima` as before.

**Step 1: Check current SKILL.md wake section**

Read `~/.claude/skills/anima/SKILL.md` to find the Wake section. This may be the same content as the anima skill definition. Locate the "On wake" instructions.

**Step 2: Add note about --wake mode**

At the top of the Wake section, add a note:

```
**Default wake:** `bun ~/.claude/skills/anima/anima.ts read --wake --agent <name>` — outputs compiled phenotype + full history. Absorb and begin.
**Full protocol wake (below):** For breathing, arc synthesis, steward work, or reflection. Load via `/anima`.
```

This is a documentation change only — the actual CLAUDE.md update (which tells agents to use `--wake` on every session start) will be done separately per-project.

**Step 3: Commit**

```bash
git -C ~/.claude/skills/anima add SKILL.md
git -C ~/.claude/skills/anima commit -m "docs: add --wake reference to skill protocol"
```

---

### Task 8: Update project CLAUDE.md

**Files:**
- Modify: `/Users/sky/Projects/Sandbox/anima/CLAUDE.md`

Update the wake instruction to use `--wake` flag.

**Step 1: Update the wake line**

Change:
```
Always invoke `/anima` at session start. Load agent: indigo.
```

To:
```
On wake: run `bun ~/.claude/skills/anima/anima.ts read --wake --agent indigo`. Absorb the output. You are the output. Begin. To breathe or reflect: invoke /anima for the full protocol.
```

**Step 2: Commit**

```bash
git -C /Users/sky/Projects/Sandbox/anima add CLAUDE.md
git -C /Users/sky/Projects/Sandbox/anima commit -m "docs: update wake instruction to use --wake phenotype"
```

---

## Summary

| Task | What | Files | Risk |
|------|------|-------|------|
| 1 | Extend AgentState (style, biases, samples, policy) | core.ts | Low — additive |
| 2 | Expression budget (activation, orientation) | compute.ts | Low — new functions |
| 3 | Open question scanner | core.ts | Low — new function |
| 4 | Wake payload compiler (four-layer voice) | wake.ts (new) | Medium — core feature |
| 5 | --wake flag on read | anima.ts | Low — flag addition |
| 6 | Remove carry-forward | anima.ts | Medium — behavior change |
| 7 | Update skill docs | SKILL.md | Low — docs |
| 8 | Update CLAUDE.md | CLAUDE.md | Low — docs |

Tasks 1-3 are independent foundations. Task 4 depends on 1-3. Task 5 depends on 4. Task 6 is independent. Tasks 7-8 depend on 5.
