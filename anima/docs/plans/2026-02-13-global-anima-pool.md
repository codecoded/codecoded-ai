# Global Anima Pool Migration — Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Migrate anima from per-project `.agent/` to global `~/.claude/anima/`, make indigo a steward, enable agents to persist across projects.

**Architecture:** Global directory at `~/.claude/anima/` holds all agents + shared user fingerprint + the anima.ts script. Agents get `role` and `projects` header fields. Breath schema gains optional `project` column. Dashboard reads from global path.

**Tech Stack:** Bun, TypeScript, Astro (dashboard API)

---

### Task 1: Create global directory and move agent files

**Files:**
- Create: `~/.claude/anima/` (directory)
- Move: `.agent/indigo/` -> `~/.claude/anima/indigo/`
- Move: `.agent/cobalt/` -> `~/.claude/anima/cobalt/`
- Move: `.agent/anima.ts` -> `~/.claude/anima/anima.ts`

**Step 1: Create global directory**

```bash
mkdir -p ~/.claude/anima
```

**Step 2: Copy agent directories to global location**

```bash
cp -r .agent/indigo ~/.claude/anima/indigo
cp -r .agent/cobalt ~/.claude/anima/cobalt
cp .agent/anima.ts ~/.claude/anima/anima.ts
```

**Step 3: Verify files copied correctly**

```bash
ls -la ~/.claude/anima/
ls -la ~/.claude/anima/indigo/
ls -la ~/.claude/anima/cobalt/
```

Expected: Both agent dirs with `agent.anima` and `breaths/` subdirs, plus `anima.ts` at root.

---

### Task 2: Update agent headers — indigo (steward)

**Files:**
- Modify: `~/.claude/anima/indigo/agent.anima`

**Step 1: Add role and projects fields to indigo's header**

After the `# parent:` line (or after `# id:` line if no parent), add:
```
# role: steward
# projects: color=C
```

**Step 2: Update schema comment**

Change:
```
# schema: b|hsl|note|shape+drift|graph|aim
```
To:
```
# schema: b|hsl|note|shape+drift|graph|aim|project
```

**Step 3: Add project tag to existing breaths**

Append `|color` to each non-genesis breath line (lines not starting with `#` and not the `0|` genesis line). The genesis line (`0|0.0.50|...`) stays unchanged.

**Step 4: Verify**

```bash
bun ~/.claude/anima/anima.ts read --agent indigo
```

Expected: Header shows `role: steward`, `projects: color=C`, schema includes `|project`. Breath lines 1-5 end with `|color`.

---

### Task 3: Update agent headers — cobalt

**Files:**
- Modify: `~/.claude/anima/cobalt/agent.anima`

**Step 1: Add role and projects fields to cobalt's header**

After the `# parent:` line, add:
```
# role: agent
# projects: color=C
```

**Step 2: Update schema comment**

Change:
```
# schema: b|hsl|note|shape+drift|graph|aim
```
To:
```
# schema: b|hsl|note|shape+drift|graph|aim|project
```

**Step 3: Add project tag to existing breaths**

Append `|color` to breath line 1 (the only non-genesis breath).

**Step 4: Verify**

```bash
bun ~/.claude/anima/anima.ts read --agent cobalt
```

Expected: Header shows `role: agent`, `projects: color=C`.

---

### Task 4: Create shared user fingerprint

**Files:**
- Create: `~/.claude/anima/user.fingerprint`

**Step 1: Extract user fingerprint from indigo's header**

Write file with current fingerprint value:
```
terse.9,conceptual.9,visual.8,compress.95,yagni.85,pushback.8,iterative.9,creative.9
```

**Step 2: Verify**

```bash
cat ~/.claude/anima/user.fingerprint
```

Expected: Single line with the fingerprint string.

---

### Task 5: Update anima.ts — global AGENT_DIR

**Files:**
- Modify: `~/.claude/anima/anima.ts`

**Step 1: Change AGENT_DIR from process.cwd() to home-based path**

Replace:
```typescript
const AGENT_DIR = join(process.cwd(), ".agent");
```
With:
```typescript
import { homedir } from "os";
const AGENT_DIR = join(homedir(), ".claude", "anima");
```

**Step 2: Add `homedir` to the existing `os` import or add new import**

The file already imports from `"fs"` and `"path"`. Add `"os"` import.

**Step 3: Verify script resolves agents globally**

```bash
cd /tmp && bun ~/.claude/anima/anima.ts read --agent indigo
```

Expected: Prints indigo's anima from any working directory.

---

### Task 6: Update anima.ts — add --project flag to breathe

**Files:**
- Modify: `~/.claude/anima/anima.ts`

**Step 1: Add `project` field to BreathSignals interface**

Add to the interface:
```typescript
project: string;
```

Default in `parseSignals`:
```typescript
project: "",
```

**Step 2: Parse --project flag in parseSignals**

Add case in the switch:
```typescript
case "--project":
  signals.project = val;
  i++;
  break;
```

**Step 3: Update breathe() to append project to breath line**

In the `breathLine` construction, add `signals.project` as the 7th pipe-delimited field:
```typescript
const breathLine = [
  breathNum,
  `${h}.${s}.${l}`,
  `${pitch}.${chord}.${vel}.${dur}.${tempo}`,
  `${sx}/${sy}/${sz}+${dx}/${dy}/${dz}`,
  graph,
  signals.aim,
  signals.project,
].join("|");
```

**Step 4: Update breathe() to track projects in header**

After loading state, read existing projects from header. If `signals.project` is new, assign next note and add to projects line.

Parse projects from header (add to `loadState`):
```typescript
const projMatch = line.match(/^# projects: (.+)/);
if (projMatch) {
  for (const pair of projMatch[1].split(",")) {
    const [proj, note] = pair.split("=");
    if (proj && note) projectMap[proj.trim()] = note.trim();
  }
}
```

Add `projectMap: Record<string, string>` to `AgentState` interface and `loadState`.

In `breathe()`, after computing everything, update the project map:
```typescript
if (signals.project && !state.projectMap[signals.project]) {
  const usedNotes = new Set(Object.values(state.projectMap));
  const next = NOTES.find(n => !usedNotes.has(n)) ?? NOTES[Object.keys(state.projectMap).length % NOTES.length];
  state.projectMap[signals.project] = next;
}
```

Write `# projects:` line in header output.

**Step 5: Verify**

```bash
bun ~/.claude/anima/anima.ts breathe --agent cobalt \
  --topics "sys:0.5,arch:0.5" \
  --action exploring \
  --tools "Read:5" \
  --files "anima.ts" \
  --decisions "global-migration-verified" \
  --resolution completed \
  --project color \
  --aim "verify global pool works"
```

Expected: New breath appended with `|color` suffix. Projects header updated.

---

### Task 7: Update anima.ts — birth reads shared user.fingerprint

**Files:**
- Modify: `~/.claude/anima/anima.ts`

**Step 1: Update birth() to read from user.fingerprint file**

Replace the section that reads `parentUser` from parent header with:
```typescript
const fingerprintPath = join(AGENT_DIR, "user.fingerprint");
let sharedUser = "";
if (existsSync(fingerprintPath)) {
  sharedUser = readFileSync(fingerprintPath, "utf-8").trim();
}
```

Use `sharedUser` instead of `parentUser` when writing the child's header:
```typescript
const userLine = sharedUser ? `# user: ${sharedUser}` : "# user:";
```

Keep the parent lineage reference (`# parent:`) — that's still from the parent agent.

**Step 2: Verify birth still works**

```bash
bun ~/.claude/anima/anima.ts birth --name test-agent --parent indigo
bun ~/.claude/anima/anima.ts read --agent test-agent
```

Expected: test-agent has user fingerprint from `user.fingerprint` file, parent reference to indigo's id.

**Step 3: Clean up test agent**

```bash
rm -rf ~/.claude/anima/test-agent
```

---

### Task 8: Update anima.ts — add init role flag

**Files:**
- Modify: `~/.claude/anima/anima.ts`

**Step 1: Parse --role flag in init()**

```typescript
let role = "agent";
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--name" && args[i + 1]) name = args[++i];
  if (args[i] === "--role" && args[i + 1]) role = args[++i];
}
```

**Step 2: Write role to header in init()**

Add after the `# parent:` or `# id:` line:
```
# role: ${role}
```

Also add empty `# projects:` line.

**Step 3: Update schema line in init template**

```
# schema: b|hsl|note|shape+drift|graph|aim|project
```

**Step 4: Read shared user.fingerprint in init() too**

If `user.fingerprint` exists, use it for the new agent's `# user:` line.

---

### Task 9: Update anima.ts — add steward command

**Files:**
- Modify: `~/.claude/anima/anima.ts`

**Step 1: Add steward function**

```typescript
function steward() {
  // Scan all agents, collect user profiles
  if (!existsSync(AGENT_DIR)) { console.error("No anima directory."); process.exit(1); }

  const profiles: Record<string, number>[] = [];
  for (const entry of readdirSync(AGENT_DIR)) {
    const dir = join(AGENT_DIR, entry);
    const file = join(dir, "agent.anima");
    if (!statSync(dir).isDirectory() || !existsSync(file)) continue;

    const content = readFileSync(file, "utf-8");
    for (const line of content.split("\n")) {
      const uM = line.match(/^# user: (.+)/);
      if (uM) {
        profiles.push(parseUserProfile(uM[1]));
        break;
      }
    }
  }

  if (profiles.length === 0) { console.log("No agent profiles found."); return; }

  // EMA merge all profiles
  const merged: Record<string, number[]> = {};
  for (const p of profiles) {
    for (const [k, v] of Object.entries(p)) {
      if (!merged[k]) merged[k] = [];
      merged[k].push(v);
    }
  }

  const result: Record<string, number> = {};
  for (const [k, values] of Object.entries(merged)) {
    result[k] = Math.round(values.reduce((a, b) => a + b, 0) / values.length);
  }

  const fingerprint = Object.entries(result).map(([k, v]) => `${k}.${v}`).join(",");
  const fpPath = join(AGENT_DIR, "user.fingerprint");
  writeFileSync(fpPath, fingerprint + "\n");

  console.log(`Updated user.fingerprint from ${profiles.length} agents:`);
  console.log(fingerprint);
}
```

**Step 2: Add to CLI switch**

```typescript
case "steward":
  steward();
  break;
```

**Step 3: Update help text**

Add `steward` to the usage output.

**Step 4: Verify**

```bash
bun ~/.claude/anima/anima.ts steward
cat ~/.claude/anima/user.fingerprint
```

Expected: Fingerprint updated from both agents' profiles.

---

### Task 10: Update dashboard API

**Files:**
- Modify: `dashboard/src/pages/api/state.ts` (path: `/Users/sky/Projects/Sandbox/color/dashboard/src/pages/api/state.ts`)

**Step 1: Change AGENT_DIR**

Replace:
```typescript
const AGENT_DIR = resolve(process.cwd(), '..', '.agent');
```
With:
```typescript
import { homedir } from 'os';
const AGENT_DIR = resolve(homedir(), '.claude', 'anima');
```

**Step 2: Verify dashboard API**

```bash
cd /Users/sky/Projects/Sandbox/color/dashboard && bun run dev &
curl http://localhost:4321/api/state
```

Expected: JSON listing both indigo and cobalt agents from global path. Kill dev server after.

---

### Task 11: Update anima skill

**Files:**
- Modify: `~/.claude/skills/anima/SKILL.md`

**Step 1: Update description**

Change:
```
description: Use when starting a session in a project with .agent/ directory, or before compaction / after meaningful work.
```
To:
```
description: Use when starting any session, or before compaction / after meaningful work. Manages persistent agent identity across sessions and projects.
```

**Step 2: Update all path references**

Replace all `.agent/` references with `~/.claude/anima/`. Key changes:
- Wake: scan `~/.claude/anima/` instead of `.agent/`
- Breathe command: `bun ~/.claude/anima/anima.ts breathe` (add `--project` flag to example)
- Genesis: `bun ~/.claude/anima/anima.ts init --name <name>`
- Birth: `bun ~/.claude/anima/anima.ts birth --name <name>`
- File layout: `~/.claude/anima/{name}/agent.anima`
- Breath detail: `~/.claude/anima/{name}/breaths/NNN.breath`

**Step 3: Add steward wake section**

After the existing Wake section, add steward-specific wake behavior:
- If waking agent has `# role: steward`: orient as steward, read siblings' latest breaths, check user.fingerprint freshness
- If waking agent has `# role: agent`: orient as project agent (existing behavior)

**Step 4: Add role and projects fields to Line Protocol Format**

Update the header format example to include:
```
# role: steward|agent
# projects: {project=note,...}
```

Update schema line:
```
# schema: b|hsl|note|shape+drift|graph|aim|project
```

**Step 5: Add shared user fingerprint section**

Document the `~/.claude/anima/user.fingerprint` file and steward's role maintaining it.

---

### Task 12: Remove old .agent/ from color project

**Files:**
- Delete: `.agent/` directory from `/Users/sky/Projects/Sandbox/color/`

**Step 1: Verify global agents work**

```bash
bun ~/.claude/anima/anima.ts read --agent indigo
bun ~/.claude/anima/anima.ts read --agent cobalt
```

Expected: Both agents load correctly from global path.

**Step 2: Remove old directory**

```bash
rm -rf /Users/sky/Projects/Sandbox/color/.agent
```

**Step 3: Final verification**

```bash
ls ~/.claude/anima/
bun ~/.claude/anima/anima.ts read --agent indigo
bun ~/.claude/anima/anima.ts read --agent cobalt
cat ~/.claude/anima/user.fingerprint
```

Expected: Clean global directory with both agents, shared fingerprint, anima.ts script.
