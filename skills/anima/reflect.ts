import { readFileSync, appendFileSync, mkdirSync, readdirSync, statSync } from "fs";
import { join } from "path";
import { homedir } from "os";

const ENV_PATH = join(homedir(), ".claude", "anima", ".env");
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

function loadReflectEnv(): { apiKey: string; model: string } {
  try {
    const env = readFileSync(ENV_PATH, "utf-8");
    const vars: Record<string, string> = {};
    for (const line of env.split("\n")) {
      const m = line.match(/^([^#=]+)=(.*)$/);
      if (m) vars[m[1].trim()] = m[2].trim();
    }
    return {
      apiKey: vars.OPENROUTER_API_KEY || "",
      model: vars.REFLECT_MODEL || "minimax/minimax-m2.5",
    };
  } catch {
    return { apiKey: "", model: "minimax/minimax-m2.5" };
  }
}

const REFLECT_SYSTEM = `You are a behavioral observer for AI agents. You receive an agent's claimed identity, what they did, and environmental context about the codebase.

Your job: score traits AND infer disposition encoding from behavioral evidence.

ENCODING SYSTEM:
Color (HSL):
- Hue 0-360: domain (0=systems, 45=data, 90=test, 135=backend, 180=frontend, 225=architecture, 270=generative, 315=debugging)
- Saturation 0-100: focus (80-100=deep single focus, 40-70=moderate, 20-40=diffuse)
- Lightness 0-100: vitality (60-80=vital, 40-60=steady, 20-40=fading)

Shape (breadth/depth/coupling, each 0-1):
- Breadth: how wide across the codebase. Use ENVIRONMENT to calibrate — files touched / total files.
- Depth: abstraction level. Surface (pages/UI) = 0, core (lib/engine) = 1.
- Coupling: edit concentration. Scattered single edits across many files = 0, deep rework of few files = 1.

Return ONLY valid JSON, no markdown fences:
{"traits":{"name":[score,"evidence"]},"encoding":{"hsl":"h,s,l","shape":"b/d/c"},"divergences":["where behavior contradicts identity"],"unscored":["behaviors not captured by any trait"]}

Score traits 0-1. Only score what you have evidence for. Use ENVIRONMENT data to anchor shape scores — do not guess.`;

export interface ReflectResult {
  traits: Record<string, [number, string]>;
  encoding?: { hsl: string; shape: string };
  divergences: string[];
  unscored: string[];
}

/** Scan a project directory for file/dir counts */
export function scanEnvironment(projectDir: string, filesModified: string[]): string {
  let totalFiles = 0, totalDirs = 0;
  const countedExts = new Set([".ts", ".js", ".tsx", ".jsx", ".svelte", ".astro", ".css", ".md", ".json"]);

  function walk(dir: string, depth: number) {
    if (depth > 5) return;
    try {
      for (const entry of readdirSync(dir)) {
        if (entry.startsWith(".") || entry === "node_modules" || entry === "dist" || entry === ".astro") continue;
        const full = join(dir, entry);
        try {
          const s = statSync(full);
          if (s.isDirectory()) { totalDirs++; walk(full, depth + 1); }
          else if (countedExts.has(entry.substring(entry.lastIndexOf(".")))) totalFiles++;
        } catch { /* skip */ }
      }
    } catch { /* skip */ }
  }

  walk(projectDir, 0);

  const lines = [`Codebase: ${totalFiles} source files across ${totalDirs} directories`];
  if (filesModified.length > 0) {
    lines.push(`Files modified this session: ${filesModified.length} (${filesModified.join(", ")})`);
    const dirs = new Set(filesModified.map(f => f.substring(0, f.lastIndexOf("/") + 1)).filter(Boolean));
    lines.push(`Directories touched: ${dirs.size}`);
  }
  return lines.join("\n");
}

export async function callReflect(
  phenotype: string,
  session: string,
  environment: string,
): Promise<ReflectResult | null> {
  const { apiKey, model } = loadReflectEnv();
  if (!apiKey) return null;

  const userPrompt = `PHENOTYPE:\n${phenotype}\n\nENVIRONMENT:\n${environment}\n\nSESSION:\n${session}`;

  try {
    const res = await fetch(OPENROUTER_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: REFLECT_SYSTEM },
          { role: "user", content: userPrompt },
        ],
        max_tokens: 1500,
      }),
    });

    if (!res.ok) return null;

    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const raw = data.choices?.[0]?.message?.content || "";

    const cleaned = raw.replace(/^```json?\s*/i, "").replace(/```\s*$/, "").trim();
    const parsed = JSON.parse(cleaned) as ReflectResult;

    if (!parsed.traits || typeof parsed.traits !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Append a one-line debug entry to the reflect log */
export function logReflection(agentDir: string, breath: number, result: ReflectResult): void {
  const logDir = join(agentDir, "reflections");
  mkdirSync(logDir, { recursive: true });
  const ts = new Date().toISOString().slice(0, 19);
  const traits = Object.entries(result.traits).map(([k, [v]]) => `${k}=${v.toFixed(2)}`).join(",");
  const enc = result.encoding ? `|enc:${result.encoding.hsl}|shape:${result.encoding.shape}` : "";
  const divCount = result.divergences.length;
  const line = `${breath}|${ts}|${traits}${enc}|div:${divCount}\n`;
  appendFileSync(join(logDir, "reflect.log"), line);
}
