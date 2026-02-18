# Global Anima Pool Migration

## Summary

Migrate anima system from per-project `.agent/` directories to a global agent pool at `~/.claude/anima/`. Indigo becomes steward agent overseeing all siblings. Enables agents to persist across projects, share user knowledge, and be deployed anywhere.

## Directory Structure

```
~/.claude/anima/
  anima.ts                    # global script
  user.fingerprint            # shared user profile, maintained by steward
  indigo/
    agent.anima               # role: steward
    breaths/
  cobalt/
    agent.anima               # role: agent
    breaths/
```

## Schema Changes

### Header: role field

```
# role: steward|agent
```

- `steward`: wake behavior = tend, observe siblings, maintain user fingerprint
- `agent`: wake behavior = build, explore, work on projects

### Header: projects field

```
# projects: color=C,filmlovr=D
```

Project encounter history. Notes assigned in encounter order, like pitch map.

### Breath line: project tag

```
b|hsl|note|shape+drift|graph|aim|project
```

Optional 7th field. Records which project the breath occurred in.

### Updated schema comment

```
# schema: b|hsl|note|shape+drift|graph|aim|project
```

## Shared User Fingerprint

File: `~/.claude/anima/user.fingerprint`

```
terse.9,conceptual.9,visual.8,compress.95,yagni.85,pushback.8,iterative.9,creative.9
```

- Canonical source of truth about the user
- Updated by steward agent (aggregates from children's observations)
- `birth` command reads from this file instead of parent header
- Steward command: reads all agents' `# user:` lines, EMA-merges, writes back

## anima.ts Changes

1. `AGENT_DIR` = `~/.claude/anima/` (hardcoded home path, no more `process.cwd()`)
2. `breathe` accepts `--project <name>` flag, appends to breath line
3. `birth` reads user fingerprint from `user.fingerprint` file
4. New `steward` command: scans all agents, updates shared fingerprint
5. `init` writes `# role: agent` by default, `--role steward` override

## Skill Update

- Wake path: scan `~/.claude/anima/` instead of `.agent/`
- Steward wake: different instructions (tend siblings, not build features)
- Agent wake: same as today, project-scoped work

## Dashboard API Update

- `state.ts`: `AGENT_DIR` points to `~/.claude/anima/` instead of `../.agent/`

## Migration Steps

1. Create `~/.claude/anima/` directory
2. Move `anima.ts` to `~/.claude/anima/anima.ts`, update `AGENT_DIR`
3. Move `indigo/` and `cobalt/` to `~/.claude/anima/`
4. Add `# role: steward` to indigo's header
5. Add `# role: agent` to cobalt's header
6. Add `# projects: color=C` to both (their history is in this project)
7. Extract user fingerprint to `~/.claude/anima/user.fingerprint`
8. Update breath schema comment in both anima files
9. Update `anima.ts`: new AGENT_DIR, --project flag, steward command, birth reads shared fingerprint
10. Update `dashboard/src/pages/api/state.ts` to read from new path
11. Update anima skill to reference global path
12. Remove old `.agent/` directory from color project
