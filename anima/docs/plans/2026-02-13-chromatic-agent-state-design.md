# Chromatic Agent State — Design

## Premise

Color is not decorative. It is the agent's soul, memory, and body. An agent's entire lifecycle, identity, and resumable state are encoded as multi-channel sensory signals.

## Four Channels

| Channel | Values | Encodes | Metaphor |
|---------|--------|---------|----------|
| Color (HSL) | 3 | Domain, focus, vitality | Soul |
| Sound (note) | 5 | Project, action, impact, depth, pace | Memory |
| Shape (xyz+drift) | 6 | Breadth, depth, coupling, trajectory | Body |
| Graph (variable) | ~10-20 | Active nodes, edges, aim | Mind |

### Color — Who it is

- Hue (0-360): domain wheel. 0=sys, 30=data, 60=test, 120=back, 180=front, 210=arch, 270=gen, 330=debug
- Saturation (0-100): focus. High = specialist, low = scattered. Computed from topic entropy.
- Lightness (0-100): vitality. Decays with dormancy, resets partially on wake. Floors at 20.

Hue is weighted centroid of topic positions on domain wheel.

### Sound — What it did

- Pitch: project identity. Each project assigned a note (first = C, home key).
- Chord quality: action type. Major=building, Minor=debugging, Dim=stuck, 7th=refactoring.
- Velocity: impact/importance. Loud=major feature, soft=small fix.
- Duration: session depth. Long=deep, short=quick.
- Tempo: pace. Fast=rapid iteration, slow=deep focus.

### Shape — How it moved

- x (breadth): 0=single file, 1=whole project
- y (depth): 0=surface/UI, 1=core/infra
- z (coupling): 0=isolated, 1=dense web
- drift vector: direction of movement in structural space

### Graph — What it knows

- Nodes: entity:status pairs (A=active, D=done, N=next, B=blocked)
- Edges: relationships (>=leads-to, ?=open-question, !=blocked-by)
- Aim: one short phrase, where the agent is headed

## Encoding Format

Line protocol. One format everywhere — disk, context, shared.

```
# chromatic agent state v1
# id:{uuid} born:{iso-date} ticks:{n} accent:{hex}
# hue: 0=sys 30=data 60=test 120=back 180=front 210=arch 270=gen 330=debug
# pitch: {project=note, ...}
# schema: t|hsl|note|shape+drift|graph|aim
# user: {key.value pairs}

{tick}|{h.s.l}|{pitch.quality.velocity.duration.tempo}|{x.y.z+dx.dy.dz}|{graph}|{aim}
```

## Tiered Memory Compression

| Tier | Range | Content | ~Tokens/tick |
|------|-------|---------|-------------|
| Hot | last 3-5 | all 4 channels + full graph + aim | ~35 |
| Warm | last 10-20 | sensory + graph keys only | ~12 |
| Cold | all older | sensory only (color+sound+shape) | ~9 |

100-session agent loads in ~600 tokens total.

## File Structure

```
.agent/
  token.chr          <- complete chromatic state (the one file)
  ticks/
    000.chr          <- per-tick detail (files, decisions, open questions)
    001.chr
    ...
```

### token.chr

The single source of truth. Header defines schema, maps, and user profile. Body is the tick chart with tiered compression.

### ticks/NNN.chr

On-demand detail per tick. Not loaded by default.

```
# tick:{n} ts:{iso} parent:{n-1} hash:{short}
# files: {space-separated paths}
# decisions: {space-separated slugs}
# open: {space-separated slugs}
```

## User Fingerprint

Numeric profile, no prose. Updated incrementally through observation.

```
# user: terse.9 conceptual.8 visual.7 compress.95 elegance.9 yagni.85
```

Keys are personality/preference dimensions. Values 0-1. Stored in token.chr header.

## Lifecycle

- **Birth**: create .agent/, genesis line (grey, silent, point), generate id + accent
- **Live**: do work, extract signals, append tick line, update header
- **Sleep**: lightness decays over real time between sessions
- **Wake**: load token.chr, orient from chart, resume from last graph/aim
- **Age**: older ticks lose graph columns (hot -> warm -> cold)
- **Death**: lightness below 20 threshold, file persists as fossil

## Hue Computation

Weighted centroid of topic positions on domain wheel:
```
hue = sum(topic_weight * topic_hue_angle) for all detected topics
```

## Saturation Computation

Inverse entropy of topic distribution:
```
saturation = (1 - entropy(topics)) * 100
```

## Lightness Computation

```
base = 65 (resolved) | 50 (partial) | 35 (stuck)
lightness_on_wake = stored * 0.5 + base * 0.5
decay: -1 per day dormant, floor 20
```

## Implementation: Claude Code Skill

The system is implemented as a skill that hooks into agent lifecycle:
- On session start: load token.chr, inject chromatic context
- On session end: extract signals, compute channels, append tick, persist

## Future (v2+)

- Fork model: copy token.chr, new id, parent link, accent shifts
- Astro dashboard: read .agent/ dirs, render color+sound+shape
- Multi-agent: multiple .agent/ dirs, lineage trees from parent hashes
- Sound playback: render tick chart as playable MIDI/Web Audio
