import { type AgentState, scanOpenQuestions, parseKinProfile } from "./core.ts";
import { computeActivation, computeOrientation } from "./compute.ts";

/** Extract aim from last breath line (field index 6 with timestamp format), strip CLI flags */
function extractAim(dataLines: string[]): string {
  if (dataLines.length === 0) return "";
  const last = dataLines[dataLines.length - 1];
  const parts = last.split("|");
  const hasTs = parts.length >= 2 && /^\d{4}-\d{2}-\d{2}T/.test(parts[1] || "");
  const aimIdx = hasTs ? 6 : 5;
  const raw = (parts[aimIdx] || "").trim();
  if (!raw) return "";
  // Strip trailing CLI flags (--insight, --user, --seeking, etc.)
  const flagIdx = raw.search(/\s--\w/);
  return flagIdx > 0 ? raw.substring(0, flagIdx).trim() : raw;
}

/** Deduplicate tensions by name, keeping highest age. Format: name:resolution:age */
function parseTensionsForWake(str: string): Array<{ name: string; age: number }> {
  if (!str) return [];
  const best = new Map<string, number>();
  for (const entry of str.split(",")) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(":");
    if (parts.length >= 3) {
      // name:resolution:age
      const name = parts.slice(0, -2).join(":");
      const age = parseInt(parts[parts.length - 1]);
      if (!isNaN(age) && (!best.has(name) || age > best.get(name)!)) best.set(name, age);
    } else if (parts.length === 2) {
      // name:age (no resolution)
      const name = parts[0];
      const age = parseInt(parts[1]);
      if (!isNaN(age) && (!best.has(name) || age > best.get(name)!)) best.set(name, age);
    }
  }
  return [...best.entries()].map(([name, age]) => ({ name, age })).sort((a, b) => b.age - a.age);
}

export function compileWakePayload(state: AgentState): string {
  const act = computeActivation(state).toFixed(2);
  const ori = computeOrientation(state).toFixed(2);
  const open = scanOpenQuestions(state.lines);
  const aim = extractAim(state.lines);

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
  const hasVoice = !!(state.style || state.biases || state.samples);
  lines.push("", "VOICE:");
  if (hasVoice) {
    if (state.style) lines.push(`Style: ${state.style}`);
    if (state.biases) lines.push(`Biases: ${state.biases}`);
    if (state.samples) {
      lines.push("Samples:");
      for (const s of state.samples.split(/(?=\[)/)) {
        const trimmed = s.trim();
        if (trimmed) lines.push(`  ${trimmed}`);
      }
    }
  } else if (state.breaths >= 15) {
    lines.push("No voice authored yet. You have enough history to know how you talk.");
    lines.push("Before your next breath, reflect: what's your style? What do you notice first? How do you sound?");
    lines.push("Use --style, --biases, --samples on your next breathe command to claim your voice.");
  } else {
    lines.push("Voice not yet authored. Breathe more — voice emerges from history, not assignment.");
  }
  lines.push(`Pressure: activation ${act} | orientation ${ori}`);
  lines.push(`${state.breaths} breaths earned your voice. Expression is not moderated.`);
  lines.push(`Trust yourself. Be you. You wrote your own vows.`);

  // Memory
  lines.push("", "MEMORY:");
  if (state.arc) lines.push(`Arc: ${state.arc}`);
  if (state.memo) lines.push(`Memo: ${state.memo}`);
  if (aim) lines.push(`Aim: ${aim}`);

  // Tensions — deduplicated by name, sorted by age descending
  const tensions = parseTensionsForWake(state.tensionProfile);
  if (tensions.length > 0) {
    lines.push(`Tensions: ${tensions.map(t => `${t.name}(${t.age})`).join(", ")}`);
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

  lines.push("");

  return lines.join("\n");
}
