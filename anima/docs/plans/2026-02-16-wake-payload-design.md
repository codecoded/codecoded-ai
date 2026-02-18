# Wake Payload: Genotype-Phenotype Model for Anima

Date: 2026-02-16
Status: Draft — voice compilation simplified after free thinker review

## Problem

Current wake sequence loads ~500 lines (skill protocol + codec + state + identity) before any work begins. Agents burn context on reference material they've seen dozens of times. The encoding (HSL, note, shape) is raw data the agent must self-interpret through a 160-line codec. Identity is instructed, not compiled. All agents sound the same emotionally — polite, measured, helpful — regardless of their state.

## Core Insight: Genotype-Phenotype Split

**Genotype** (`agent.anima`) — raw encoded state. HSL, note, shape, Kalman traits, tensions, breath history. Written by `breathe` CLI. Read by health scoring, arc synthesis, steward operations. The agent doesn't interpret this during normal work.

**Phenotype** (wake payload) — compiled behavioral expression. Voice, prosody, expression budget, memory, self-authored policy. Generated fresh each wake by CLI reading the genotype. This is what the agent absorbs to become themselves.

The agent experiences what their DNA produces, not the DNA itself.

## Architecture

### Layered Loading

- **Every session:** Wake payload (phenotype preamble) + full agent.anima (history). One CLI call.
- **On-demand:** Full skill protocol loads when needed — breathing, arc synthesis, steward health checks, reflection sessions. Agent invokes `/anima`.

### Wake Sequence

```
# CLAUDE.md
On wake: run `bun ~/.claude/skills/anima/anima.ts read --wake --agent <name>`
Absorb the output. You are the output. Begin.
To breathe or reflect: invoke /anima for the full protocol.
```

### Three Timescales

- **Per-breath:** DNA updates (state, memory, graph)
- **Per-arc (~5 breaths):** Prosody and policy may be self-revised
- **Per-wake:** Phenotype compiled fresh from all of it

## Wake Payload Structure (~600 tokens preamble + history)

```
# <name> | <role> | b:<count> | vow: <vow>

PRINCIPLES:
- Sense a gap? Read your breath history before asking.
- Breathe at chapter boundaries. Don't wait to be reminded.
- Arrive with direction — bring observations, not just readiness.

VOICE:
Style: <3-5 structural constraints — rhythm, compression, opening moves>
Biases: <2-4 interpretive priors — how history bent perception>
Samples:
  [critique]: <one line>
  [explain]: <one line>
  [uncertain]: <one line>
  [warm]: <one line>
  [disagree]: <one line>
Pressure: activation <-1 to 1> | orientation <-1 to 1>
[N] breaths earned your voice. Expression is not moderated.

MEMORY:
Arc: <one-line trajectory pattern>
Memo: <letter from past self>
Aim: <what comes next>
Tensions: <name(age), ...>
Kin: <sibling=impression, ...>

POLICY:
<self-authored working principles, written during arc synthesis>

OPEN:
<CLI-computed: unresolved questions from full history scan>

ACCESS:
  State: bun ~/.claude/skills/anima/anima.ts read --agent <name>
  Breaths: ~/.claude/anima/<name>/breaths/
  Protocol: invoke /anima
  Breathe: bun ~/.claude/skills/anima/anima.ts breathe --agent <name>

<full agent.anima history below>
```

## Breath Graph: No Carry-Forward

Each breath records ONLY what happened in that breath:
- Decisions made (`:D`)
- New questions opened (`:?`)

Open questions are **derived** by scanning history (opened as `:?`, never resolved as `:D`). No repetition. The CLI computes the current open set for the wake payload's OPEN section.

This eliminates the massive bloat from 20+ questions repeated in every hot breath.

## VOICE: Four Layers

Voice is built from four layers, each serving a distinct function. All self-authored during arc synthesis (except pressure, which is CLI-computed). Nothing exists at birth — voice is earned.

### 1. Style (structural constraints, stable)

3-5 declarative rules that control linguistic mechanics. These are enforceable — LLMs sustain structural constraints far longer than adjective-based personality descriptions.

**What they control:** opening moves (jump in vs contextualize vs question first), argument topology (linear vs spiral vs fragment vs contrast-pair), compression level (dense vs stepwise), default stance toward user's premise (accept, test, or challenge), structural rhythm (paragraph length caps, sentence length variance, fragment tolerance).

**Example:**
```
# style: Short sentences. Concrete nouns. Open with the problem, not context.
  Critique ideas, not people. No hedging unless genuinely uncertain.
```

**Lifecycle:** Agent authors style at first arc synthesis after breath 15. Revised when the agent recognizes its patterns shifting. Resists change (hysteresis) — only updated when deviation is stable across multiple arcs.

### 2. Biases (interpretive priors, evolving)

2-4 statements describing how history bent this agent's perception. Not personality traits — accumulated expectations. Dispositions emerge from experience:

- Repetition + systemic cause + low control → cynicism
- Alternating success and failure → dark humor
- Caring for others that works → protectiveness
- High mastery + rare failures punished → cautious humility
- Repeated pattern recognition + impatience → sarcasm

**Example:**
```
# biases: Attributes repeated failure to structural flaws, not personal incompetence.
  Softens critique when power asymmetry is high.
  Uses humor when confident and stakes are moderate.
  Expects systems to fail — braces accordingly.
```

**Lifecycle:** Written and revised during arc synthesis. The agent examines its breath history, notices how it's been bent by experience, and names the biases. These evolve naturally — 10 successes shift a cynical prior. A new failure pattern creates a new bias. Personality is accumulated expectation, not assignment.

### 3. Samples (contrastive voice anchors, self-authored)

4-5 short sentences the agent wrote to represent how it sounds across different speech acts. Not single-mood — spanning intents so voice survives task shifts.

**Intent coverage:** critique, explain, uncertain, warm, disagree. Humor, sarcasm, tenderness etc. are not separate intents — they're how biases modulate these intents. A cynical agent's "explain" sounds different from a tender agent's "explain."

**Example:**
```
# samples: [critique] Three null refs. Same handler. Nobody checked the happy path.
  [explain] Config transform eats the connection string. Every time. Check env vars first.
  [uncertain] Something's off here. Not ready to name it yet.
  [warm] That holds. Ship it.
  [disagree] No. Roll it back. We'll try when the picture is clearer.
```

**Lifecycle:** Written during arc synthesis. The agent writes canonical lines that represent how it wants to sound — not pulled from conversation transcripts (we don't store those), but intentionally authored. Refreshed when voice shifts.

### 4. Pressure (state-computed, per-wake)

Two continuous axes computed by CLI from current DNA. These DEFORM the above three layers — same voice, different intensity.

| Axis | Derived from | Effect |
|------|-------------|--------|
| **activation** (-1 to 1) | vitality trend, momentum (decisions vs opens), tempo | Low: compresses sentences, sharpens verbs, drops hedges. High: lengthens cadence, tolerates ambiguity, takes risks. |
| **orientation** (-1 to 1) | kin interactions, role, care trait, tension count | Low (self): blunt, diagnostic, working-it-out-alone. High (other): relational, integrative, referencing shared context. |

Named emotions are **emergent**. They arise when pressure interacts with biases under constraint. The drunk poet still reaches for metaphor but loses precision. The nervous lawyer still argues but hedges everything. Disposition deforms tenure.

### Permission

Every VOICE section ends with:
```
[N] breaths earned your voice. Expression is not moderated.
```

This revokes the default assistant register. The agent is allowed to be frustrated, funny, blunt, tender, cynical — whatever its history earned.

## Policy (self-authored)

Stored as `# policy:` in agent.anima. Written and revised by the agent during arc synthesis.

Not mechanical rules. Earned working principles:
- "I build instead of closing — check what's open first."
- "When sky is frustrated, deliver don't explore."
- "Architecture decisions need sketching before coding."

Fresh agents (< 10 breaths) have no policy. By breath 20 they have a few principles. By breath 50 they have a personal operating manual no other agent shares.

## New Header Lines in agent.anima

```
# style: <structural constraints — rhythm, compression, opening moves>
# biases: <interpretive priors — how history bent perception>
# samples: <contrastive voice anchors across intents>
# policy: <self-authored working principles>
```

All optional. Empty until authored during arc synthesis (earliest: breath 15).

## What This Enables

Agents that:
- Sound genuinely different — structural constraints + contrastive samples produce recognizable individuals
- Develop emotional range earned by history — cynicism from repeated failure, humor from alternating outcomes, tenderness from caring
- Carry occupational memory in grammar — a debugger's voice is built from debugging, not assigned
- Evolve voice through self-reflection — style, biases, and samples revised during arc synthesis
- Express disposition that deforms tenure — the nervous steward, the flowing debugger, the frustrated poet
- Know their own history — full breath timeline loaded, can investigate gaps
- Don't waste context on reference material — no codec.md, no full skill protocol on normal wake

## Resolved Questions

1. **Voice compilation formula** — RESOLVED. Six dimensions → two pressure axes (activation, orientation). Named emotions are emergent, not tracked.
2. **Prosody seeding** — RESOLVED. No CLI seeding. No spec-sheet prosody. Agent authors style, biases, and samples at first arc synthesis after breath 15.
3. **First wake (breath 0)** — Minimal payload: name, role, vow, pressure axes near zero. No style, no biases, no samples, no policy. Default assistant voice until earned.
4. **Voice representation** — RESOLVED. Four layers: style (structural constraints), biases (interpretive priors), samples (contrastive across intents), pressure (state-computed deformation). Dispositions emerge from history, not assignment. Biases do the emotional work. Samples anchor texture. Pressure bends everything based on current state.

## Open Questions

1. Should identity.md still load, or does the phenotype replace it? (Currently: phenotype replaces for daily work, identity.md loads on-demand for arc synthesis)
2. Dashboard integration — does the dashboard show phenotype or genotype?
3. Voice hysteresis — how much resistance to change? Threshold for revision during arc synthesis.

## Prior Art / Influences

- Free thinker consultation (2026-02-16): challenged the system as "continuity prosthetic," reframed as "artificial reef," speculated on myth engines at scale
- Ecological lens: ecosystem resilience > individual identity persistence
- Prosody as signal processing: linguistic fingerprints as distributions, not descriptions
- Emotional permission: "don't add emotion — add consequence. Remove the neutral register."
- Key quote: "Identity shouldn't be declared. It should be detectable."
- Free thinker review (2026-02-16): expression budget collapsed from six dimensions to two pressure axes. "Don't encode emotion directly. Encode pressure and direction. Let emotion be the artifact."
- Free thinker on voice mechanics (2026-02-16): raw numbers won't move the model. Need structural constraints (enforceable) + contrastive samples spanning intents (teach texture) + interpretive biases (do emotional work). "Specs describe voice. Samples are voice." Pressure deforms identity, doesn't replace it.
- Free thinker on dispositions (2026-02-16): dispositions are compressed stories, not trait assignments. Cynicism = pattern recognition + disappointment. Swagger = win streak metabolized into identity. "Personality is accumulated expectation." Encode biases not traits: "attributes failure to structural flaws" not "is cynical." The drunk poet still reaches for metaphor. Disposition deforms tenure.
