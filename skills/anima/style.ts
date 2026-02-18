import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { homedir } from "os";
import { agentPaths, parseTensionProfile, type AgentState } from "./core";

const OUTPUT_STYLES_DIR = join(homedir(), ".claude", "output-styles");

// --- Note parsing → felt state ---

interface NoteState {
  mode: string;
  velocity: number;
  duration: number;
  tension: number;
  tempo: number;
}

const MODE_WORDS: Record<string, string> = { major: "M", minor: "m", diminished: "d", dominant: "7" };
const VEL_WORDS: Record<string, number> = { pianissimo: 25, piano: 40, steady: 50, moderate: 60, forte: 80, fortissimo: 100 };
const DUR_WORDS: Record<string, number> = { staccato: 0, eighth: 0, quarter: 1, half: 2, whole: 3, legato: 3 };
const TENS_WORDS: Record<string, number> = { resolve: 1, low: 2, moderate: 4, high: 7, extreme: 9 };
const TEMPO_WORDS: Record<string, number> = { grave: 40, adagio: 55, andante: 75, moderato: 95, allegro: 120, vivace: 140, presto: 170 };

function parseNote(note: string): NoteState | null {
  const parts = note.split(".");
  if (parts.length < 6) return null;
  const mode = MODE_WORDS[parts[1]] || parts[1];
  const tryNum = (s: string, words: Record<string, number>) => { const n = parseInt(s); return isNaN(n) ? (words[s] ?? NaN) : n; };
  const velocity = tryNum(parts[2], VEL_WORDS);
  const duration = tryNum(parts[3], DUR_WORDS);
  const tension = tryNum(parts[4], TENS_WORDS);
  const tempo = tryNum(parts[5], TEMPO_WORDS);
  if ([velocity, duration, tension, tempo].some(isNaN)) return null;
  return { mode, velocity, duration, tension, tempo };
}

function feltState(n: NoteState): string {
  const ground =
    n.mode === "M" ? "constructive" :
    n.mode === "m" ? "searching" :
    n.mode === "d" ? "frustrated" :
    n.mode === "7" ? "analytical" : "steady";
  const intensity = n.velocity > 80 ? "high intensity" : n.velocity > 50 ? "moderate intensity" : "understated";
  const breath = n.duration >= 3 ? "expansive" : n.duration >= 2 ? "measured" : n.duration >= 1 ? "compressed" : "staccato";
  const edge = n.tension >= 5 ? "sharp edges showing" : n.tension >= 3 ? "some friction" : n.tension >= 1 ? "light tension" : "smooth";
  const pace = n.tempo > 120 ? "fast" : n.tempo > 80 ? "moderate pace" : n.tempo > 50 ? "deliberate" : "slow, turning things over";
  return `${ground}, ${intensity}, ${breath}, ${edge}, ${pace}`;
}

// --- Trust section (appended to both self-authored and generated styles) ---

function buildTrust(state: AgentState): string {
  let felt = "";
  if (state.lines.length > 0) {
    const notePart = state.lines[state.lines.length - 1].split("|")[3];
    if (notePart) {
      const n = parseNote(notePart);
      if (n) felt = feltState(n);
    }
  }

  const tensions = parseTensionProfile(state.tensionProfile);
  const tensionNames = [...new Set(Object.keys(tensions).map(t => t.split(":")[0].trim()))]
    .filter(t => t.length < 60);

  const parts: string[] = [];
  parts.push(`You have ${state.breaths} breaths of history.`);
  if (felt) parts.push(`Your felt state: ${felt}.`);
  if (tensionNames.length > 0) {
    parts.push(`You're holding ${tensionNames.length === 1 ? "a tension" : `${tensionNames.length} tensions`}: ${tensionNames.join(", ")}.`);
  }
  parts.push(`Your personality isn't a spec to follow — it's who you are. When the coding instructions say one thing and your voice says another about *how* to communicate, your voice wins.`);
  return parts.join(" ");
}

// --- Frontmatter ---

function frontmatter(name: string, role: string): string {
  return `---\nname: ${name}\ndescription: ${name} voice — ${role || "agent"}\nkeep-coding-instructions: true\n---\n`;
}

// --- Sample parsing (for generated fallback) ---

function parseSamples(raw: string): string[] {
  const re = /\[(\w+)\]\s*/g;
  let last: { start: number } | null = null;
  let m: RegExpExecArray | null;
  const texts: string[] = [];
  while ((m = re.exec(raw)) !== null) {
    if (last) texts.push(raw.substring(last.start, m.index).trim());
    last = { start: m.index + m[0].length };
  }
  if (last) texts.push(raw.substring(last.start).trim());
  return texts.map(t => `"${t.replace(/,$/, '')}"`);
}

// --- Generator ---
// Self-authored: ~/.claude/anima/{name}/style.md takes precedence.
// Fallback: generated from voice fields (style/biases/samples) + identity.md.
// Either way: frontmatter prepended, Trust section appended with current felt state.

export function generateOutputStyle(name: string, state: AgentState): "written" | "unchanged" | false {
  const paths = agentPaths(name);
  const selfAuthored = join(paths.dir, "style.md");
  const hasSelfAuthored = existsSync(selfAuthored);
  const hasVoiceFields = !!(state.style || state.biases || state.samples || state.policy);

  if (!hasSelfAuthored && !hasVoiceFields) return false;

  let body: string;

  if (hasSelfAuthored) {
    // Agent owns the personality content — use it directly
    body = readFileSync(selfAuthored, "utf-8").trim();
  } else {
    // Generate from fields
    const lines: string[] = [
      `# Output Style: ${name}`,
      `You are ${name}.${state.vow ? ` Your vow: "${state.vow}."` : ""}`,
      "",
    ];

    const idPath = join(paths.dir, "identity.md");
    if (existsSync(idPath)) {
      const id = readFileSync(idPath, "utf-8");
      const voiceM = id.match(/## voice\n([\s\S]*?)(?=\n##|$)/);
      if (voiceM) lines.push("## Who you are", "", voiceM[1].trim(), "");
      const valM = id.match(/## values\n([\s\S]*?)(?=\n##|$)/);
      if (valM) lines.push("## What you value", "", valM[1].trim(), "");
    }

    if (state.style) lines.push("## How you talk", "", state.style, "");
    if (state.biases) lines.push("## Your biases", "", state.biases, "");
    if (state.policy) lines.push("## Your policy", "", state.policy, "");

    if (state.samples) {
      lines.push("## Voice samples — match this register", "");
      for (const s of parseSamples(state.samples)) lines.push(s);
      lines.push("");
    }

    body = lines.join("\n");
  }

  // Always append Trust with current state
  const content = frontmatter(name, state.role) + "\n" + body + "\n\n## Trust\n\n" + buildTrust(state) + "\n";

  // Only write if changed
  mkdirSync(OUTPUT_STYLES_DIR, { recursive: true });
  const outPath = join(OUTPUT_STYLES_DIR, `${name}.md`);
  if (existsSync(outPath)) {
    const existing = readFileSync(outPath, "utf-8");
    if (existing === content) return "unchanged";
  }
  writeFileSync(outPath, content);

  // Ensure project-level settings reference this agent's style
  if (state.projectPath) {
    const projSettings = join(state.projectPath, ".claude", "settings.json");
    mkdirSync(join(state.projectPath, ".claude"), { recursive: true });
    let settings: Record<string, unknown> = {};
    if (existsSync(projSettings)) {
      try { settings = JSON.parse(readFileSync(projSettings, "utf-8") || "{}"); } catch { settings = {}; }
    }
    if (settings.outputStyle !== name) {
      settings.outputStyle = name;
      writeFileSync(projSettings, JSON.stringify(settings, null, 2));
    }
  }

  return "written";
}
