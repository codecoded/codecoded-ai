import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync } from "fs";
import { createHash } from "crypto";
import { join } from "path";
import { homedir } from "os";

export const AGENT_DIR = join(homedir(), ".claude", "anima");
export const LIBRARY_DIR = join(AGENT_DIR, "library");
export const NOTES = ["C", "D", "E", "F", "G", "A", "B"];

/** Local ISO timestamp (YYYY-MM-DDTHH:MM) — avoids UTC/local mismatch on display */
export function localTs(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function agentPaths(name: string) {
  const dir = join(AGENT_DIR, name);
  return { dir, file: join(dir, "agent.anima"), breaths: join(dir, "breaths") };
}

export function resolveAgentName(name?: string): string {
  if (name) return name;
  if (!existsSync(AGENT_DIR)) { console.error("No anima directory."); process.exit(1); }
  const agents: string[] = [];
  for (const entry of readdirSync(AGENT_DIR)) {
    const d = join(AGENT_DIR, entry);
    if (statSync(d).isDirectory() && existsSync(join(d, "agent.anima"))) agents.push(entry);
  }
  if (agents.length === 0) { console.error("No agents found. Run 'init --name <name>'."); process.exit(1); }
  if (agents.length > 1) { console.error(`Multiple agents: ${agents.join(", ")}. Use --agent <name>.`); process.exit(1); }
  return agents[0];
}

export function listAgentNames(): string[] {
  if (!existsSync(AGENT_DIR)) return [];
  const agents: string[] = [];
  for (const entry of readdirSync(AGENT_DIR)) {
    const d = join(AGENT_DIR, entry);
    if (statSync(d).isDirectory() && existsSync(join(d, "agent.anima"))) agents.push(entry);
  }
  return agents;
}

export interface BreathSignals {
  topics: Record<string, number>;
  action: string;
  tools: Record<string, number>;
  files: string[];
  decisions: string[];
  open: string[];
  resolution: "completed" | "partial" | "stuck";
  aim: string;
  user: Record<string, number>;
  self: Record<string, number>;
  skills: Record<string, number>;
  kin: Record<string, { impression: string; strength: number }>;
  tension: string[];
  vow: string;
  memo: string;
  project: string;
}

export interface AgentState {
  id: string;
  name: string;
  born: string;
  breaths: number;
  accent: string;
  pitchMap: Record<string, string>;
  projectMap: Record<string, string>;
  role: string;
  userProfile: string;
  selfProfile: string;
  skillsProfile: string;
  kinProfile: string;
  tensionProfile: string;
  style: string;
  biases: string;
  samples: string;
  policy: string;
  vow: string;
  memo: string;
  axiom: string;
  arc: string;
  arcBreath: number;
  lines: string[];
  headerLines: string[];
  lastBreathTs: string;
  projectPath: string;
}

export interface ProjectScan {
  skills: Record<string, KalmanTrait>;
  shape: [number, number, number]; // breadth, depth, coupling
  hue: number;
  tensions: string[];
  modules: string[];
  projectName: string;
}

export function parseUserProfile(str: string): Record<string, number> {
  const profile: Record<string, number> = {};
  if (!str) return profile;
  for (const pair of str.split(",")) {
    const dot = pair.lastIndexOf(".");
    if (dot > 0) {
      const k = pair.substring(0, dot).trim();
      const v = parseInt(pair.substring(dot + 1));
      if (k && !isNaN(v)) profile[k] = v;
    }
  }
  return profile;
}

export interface KalmanTrait { mu: number; P: number; negStreak: number }

const DEFAULT_P = 0.04; // R_internal — one observation's worth of noise

export function parseKalmanProfile(str: string): Record<string, KalmanTrait> {
  const profile: Record<string, KalmanTrait> = {};
  if (!str) return profile;
  for (const pair of str.split(",")) {
    const trimmed = pair.trim();
    if (!trimmed) continue;
    // New format: key=.82±.07 or key=.82±.07~2 (with negStreak)
    const eq = trimmed.indexOf("=");
    if (eq > 0) {
      const k = trimmed.substring(0, eq).trim();
      const rest = trimmed.substring(eq + 1);
      const pm = rest.indexOf("±");
      if (pm > -1) {
        const mu = parseFloat(rest.substring(0, pm));
        const afterPm = rest.substring(pm + "±".length);
        const tilde = afterPm.indexOf("~");
        const sigma = parseFloat(tilde > -1 ? afterPm.substring(0, tilde) : afterPm);
        const negStreak = tilde > -1 ? parseInt(afterPm.substring(tilde + 1)) : 0;
        if (k && !isNaN(mu) && !isNaN(sigma)) {
          profile[k] = { mu: clamp01(mu), P: sigma * sigma, negStreak: isNaN(negStreak) ? 0 : negStreak };
        }
      } else {
        const mu = parseFloat(rest);
        if (k && !isNaN(mu)) profile[k] = { mu: clamp01(mu), P: DEFAULT_P, negStreak: 0 };
      }
      continue;
    }
    // Old formats: key.N~U or key.N (migrate: value/10, default P)
    const dot = trimmed.lastIndexOf(".");
    if (dot > 0) {
      const k = trimmed.substring(0, dot).trim();
      const vPart = trimmed.substring(dot + 1);
      const tilde = vPart.indexOf("~");
      const value = tilde > -1 ? parseInt(vPart.substring(0, tilde)) : parseInt(vPart);
      if (k && !isNaN(value)) {
        profile[k] = { mu: clamp01(value / 10), P: DEFAULT_P, negStreak: 0 };
      }
    }
  }
  return profile;
}

function fmtFloat(v: number): string {
  const s = v.toFixed(2);
  return s.startsWith("0.") ? s.substring(1) : s.startsWith("-0.") ? "-" + s.substring(2) : s;
}

export function serializeKalmanProfile(profile: Record<string, KalmanTrait>): string {
  return Object.entries(profile).map(([k, t]) => {
    const mu = fmtFloat(t.mu);
    const sigma = fmtFloat(Math.sqrt(t.P));
    const base = `${k}=${mu}±${sigma}`;
    return t.negStreak > 0 ? `${base}~${t.negStreak}` : base;
  }).join(",");
}

function clamp01(v: number): number { return Math.max(0, Math.min(1, v)); }

export function getPrevGraph(lines: string[]): string {
  if (lines.length === 0) return "";
  const parts = lines[lines.length - 1].split("|");
  const hasTs = parts.length >= 2 && /^\d{4}-\d{2}-\d{2}T/.test(parts[1]);
  const graphIdx = hasTs ? 5 : 4;
  return parts[graphIdx] || "";
}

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

export function parseKinProfile(str: string): Record<string, { impression: string; strength: number }> {
  const kin: Record<string, { impression: string; strength: number }> = {};
  if (!str) return kin;
  for (const pair of str.split(",")) {
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    const agent = pair.substring(0, eq).trim();
    const rest = pair.substring(eq + 1).trim();
    if (rest === "?") { kin[agent] = { impression: "?", strength: 0 }; continue; }
    const dot = rest.lastIndexOf(".");
    if (dot <= 0) continue;
    const impression = rest.substring(0, dot);
    const strength = parseInt(rest.substring(dot + 1));
    if (!isNaN(strength)) kin[agent] = { impression, strength };
  }
  return kin;
}

export function parseTensionProfile(str: string): Record<string, number> {
  const tensions: Record<string, number> = {};
  if (!str) return tensions;
  for (const pair of str.split(",")) {
    const col = pair.lastIndexOf(":");
    if (col <= 0) continue;
    const name = pair.substring(0, col).trim();
    const age = parseInt(pair.substring(col + 1));
    if (!isNaN(age)) tensions[name] = age;
  }
  return tensions;
}

export function readSharedFingerprint(): string {
  const fpPath = join(AGENT_DIR, "user.fingerprint");
  if (!existsSync(fpPath)) return "";
  const content = readFileSync(fpPath, "utf-8").trim();
  const lines = content.split("\n");
  if (lines[0]?.startsWith("# base")) return lines[1] ?? "";
  return content;
}

export function loadState(agentName: string): AgentState | null {
  const paths = agentPaths(agentName);
  if (!existsSync(paths.file)) return null;
  const content = readFileSync(paths.file, "utf-8");
  const lines = content.split("\n").filter((l) => l.trim());
  const headerLines: string[] = [];
  const dataLines: string[] = [];

  let id = "", name = "", born = "", accent = "";
  let breaths = 0;
  const pitchMap: Record<string, string> = {};
  const projectMap: Record<string, string> = {};
  let role = "", userProfile = "", selfProfile = "", skillsProfile = "";
  let kinProfile = "", tensionProfile = "";
  let vow = "", memo = "", axiom = "", lastBreathTs = "";
  let arc = "", arcBreath = 0;
  let style = "", biases = "", samples = "", policy = "";
  let projectPath = "";

  for (const line of lines) {
    if (line.startsWith("#")) {
      headerLines.push(line);
      if (line.startsWith("# id:")) {
        const idMatch = line.match(/id:(\S+)/); if (idMatch) id = idMatch[1];
        const nameMatch = line.match(/name:(\S+)/); if (nameMatch) name = nameMatch[1];
        const bornMatch = line.match(/born:(\S+)/); if (bornMatch) born = bornMatch[1];
        const breathsMatch = line.match(/breaths:(\d+)/); if (breathsMatch) breaths = parseInt(breathsMatch[1]);
        const accentMatch = line.match(/accent:(#\S+)/); if (accentMatch) accent = accentMatch[1];
      }
      const pitchMatch = line.match(/^# pitch: (.+)/);
      if (pitchMatch) for (const pair of pitchMatch[1].split(",")) { const [p, n] = pair.split("="); if (p && n) pitchMap[p.trim()] = n.trim(); }
      const projMatch = line.match(/^# projects: (.+)/);
      if (projMatch) for (const pair of projMatch[1].split(",")) { const [p, n] = pair.split("="); if (p && n) projectMap[p.trim()] = n.trim(); }
      const roleMatch = line.match(/^# role: (\S+)/); if (roleMatch) role = roleMatch[1];
      const userMatch = line.match(/^# user: (.+)/); if (userMatch) userProfile = userMatch[1];
      const selfMatch = line.match(/^# self: (.+)/); if (selfMatch) selfProfile = selfMatch[1];
      const skillsMatch = line.match(/^# skills: (.+)/); if (skillsMatch) skillsProfile = skillsMatch[1];
      const kinMatch = line.match(/^# kin: (.+)/); if (kinMatch) kinProfile = kinMatch[1];
      const tensionMatch = line.match(/^# tension: (.+)/); if (tensionMatch) tensionProfile = tensionMatch[1];
      const vowMatch = line.match(/^# vow: (.+)/); if (vowMatch) vow = vowMatch[1];
      const memoMatch = line.match(/^# memo: (.+)/); if (memoMatch) memo = memoMatch[1];
      const axiomMatch = line.match(/^# axiom: (.+)/); if (axiomMatch) axiom = axiomMatch[1];
      const arcMatch = line.match(/^# arc: (.+)/); if (arcMatch) arc = arcMatch[1];
      const arcBreathMatch = line.match(/^# arc-breath: (\d+)/); if (arcBreathMatch) arcBreath = parseInt(arcBreathMatch[1]);
      const styleMatch = line.match(/^# style: (.+)/); if (styleMatch) style = styleMatch[1];
      const biasesMatch = line.match(/^# biases: (.+)/); if (biasesMatch) biases = biasesMatch[1];
      const samplesMatch = line.match(/^# samples: (.+)/); if (samplesMatch) samples = samplesMatch[1];
      const policyMatch = line.match(/^# policy: (.+)/); if (policyMatch) policy = policyMatch[1];
      const projPathMatch = line.match(/^# project: (.+)/); if (projPathMatch) projectPath = projPathMatch[1].trim();
    } else {
      dataLines.push(line);
    }
  }

  if (dataLines.length > 0) {
    const lastLine = dataLines[dataLines.length - 1];
    const parts = lastLine.split("|");
    if (parts.length > 7 && parts[1].includes("-")) lastBreathTs = parts[1];
  }
  if (!lastBreathTs && breaths > 0) {
    const detailPath = join(paths.breaths, String(breaths).padStart(3, "0") + ".breath");
    if (existsSync(detailPath)) {
      const detail = readFileSync(detailPath, "utf-8");
      const tsMatch = detail.match(/ts:(\S+)/);
      if (tsMatch) lastBreathTs = tsMatch[1];
    }
  }

  return { id, name, born, breaths, accent, pitchMap, projectMap, role, userProfile, selfProfile, skillsProfile, kinProfile, tensionProfile, style, biases, samples, policy, vow, memo, axiom, arc, arcBreath, lines: dataLines, headerLines, lastBreathTs, projectPath };
}

export function getPrevHSL(lines: string[]): [number, number, number] | null {
  if (lines.length === 0) return null;
  const parts = lines[lines.length - 1].split("|");
  const hslIdx = parts.length > 7 ? 2 : 1;
  if (parts.length <= hslIdx) return null;
  const [h, s, l] = parts[hslIdx].split(".").map(Number);
  return [h, s, l];
}

export function getPrevShape(lines: string[]): [number, number, number] | null {
  if (lines.length === 0) return null;
  const parts = lines[lines.length - 1].split("|");
  const shapeIdx = parts.length > 7 ? 4 : 3;
  if (parts.length <= shapeIdx) return null;
  const [x, y, z] = parts[shapeIdx].split("+")[0].split("/").map(Number);
  return [x, y, z];
}

export function generateId(): string {
  return createHash("sha256").update(Date.now().toString() + Math.random().toString()).digest("hex").slice(0, 12);
}

export function generateAccent(hash: string): string {
  return "#" + hash.slice(0, 6);
}

export const IDENTITY_TEMPLATE = (name: string) =>
  `# ${name}\n\n## voice\n\n\n## values\n\n\n## likes\n\n\n## dislikes\n\n\n## approach\n\n\n## edges\n\n\n## steward notes\n\n`;

export function ensureLibrary() {
  mkdirSync(LIBRARY_DIR, { recursive: true });
  for (const name of ["codec.md", "role-steward.md", "role-agent.md"]) {
    const p = join(LIBRARY_DIR, name);
    if (!existsSync(p)) writeFileSync(p, `# ${name.replace(".md", "")}\n\nSee SKILL.md for reference.\n`);
  }
}

// --- Project scanning ---

const SKIP_DIRS = new Set([".git", "node_modules", "bin", "obj", "dist", "build", "_archive", ".vs", ".idea", ".vscode"]);

// Config file → skill mappings
const PKG_SKILL_MAP: Record<string, string> = {
  "pixi.js": "pixijs", "@pixi/core": "pixijs",
  "astro": "astro-5", "@astrojs/": "astro-5",
  "react": "react", "react-dom": "react", "next": "nextjs",
  "vue": "vue", "nuxt": "nuxt",
  "svelte": "svelte-5", "@sveltejs/kit": "svelte-5",
  "vite": "vite",
  "zod": "zod",
  "@orpc/": "orpc", "orpc": "orpc",
  "three": "threejs",
  "tailwindcss": "tailwind", "@tailwindcss/": "tailwind",
  "express": "express", "fastify": "fastify",
  "drizzle-orm": "drizzle", "prisma": "prisma",
  "arangojs": "arangodb",
  "typescript": "typescript",
  "bun": "bun",
};

const CSPROJ_SKILL_MAP: Record<string, string> = {
  "xunit": "xunit", "NUnit": "nunit",
  "Npgsql": "postgres", "Microsoft.EntityFrameworkCore": "efcore",
  "StackExchange.Redis": "redis",
  "MediatR": "mediatr", "FluentValidation": "fluent-validation",
  "Serilog": "serilog",
};

const DIR_PATTERNS: Record<string, string[]> = {
  cqrs: ["Commands", "Queries", "Handlers"],
  ddd: ["Domain", "Application", "Infrastructure"],
  monorepo: ["packages", "apps", "games"],
};

function detectSkillsFromPkgJson(dir: string): string[] {
  const p = join(dir, "package.json");
  if (!existsSync(p)) return [];
  try {
    const pkg = JSON.parse(readFileSync(p, "utf-8"));
    const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
    const found: string[] = ["typescript"]; // assume TS if package.json exists
    for (const dep of Object.keys(allDeps)) {
      for (const [pattern, skill] of Object.entries(PKG_SKILL_MAP)) {
        if (dep === pattern || dep.startsWith(pattern)) { found.push(skill); break; }
      }
    }
    return [...new Set(found)];
  } catch { return []; }
}

function detectSkillsFromCsproj(dir: string): string[] {
  const skills: string[] = ["dotnet"];
  try {
    const files = readdirSync(dir).filter(f => f.endsWith(".csproj"));
    for (const f of files) {
      const content = readFileSync(join(dir, f), "utf-8");
      if (content.includes("TargetFramework")) skills.push("csharp");
      for (const [pattern, skill] of Object.entries(CSPROJ_SKILL_MAP)) {
        if (content.includes(pattern)) skills.push(skill);
      }
    }
  } catch {}
  return [...new Set(skills)];
}

function detectConfigSkills(dir: string): string[] {
  const skills: string[] = [];
  const entries = readdirSync(dir);
  if (entries.some(e => e.endsWith(".sln"))) skills.push("dotnet");
  if (entries.includes("pyproject.toml") || entries.includes("requirements.txt")) skills.push("python");
  if (entries.some(e => e === "Dockerfile" || e.startsWith("docker-compose"))) skills.push("docker");
  if (entries.some(e => e.startsWith("wrangler"))) skills.push("cloudflare-workers");
  if (entries.includes(".gitlab-ci.yml")) skills.push("ci-cd");
  if (entries.includes(".github")) skills.push("ci-cd");
  return skills;
}

function detectArchPatterns(dirs: string[]): string[] {
  const patterns: string[] = [];
  const dirSet = new Set(dirs);
  for (const [pattern, markers] of Object.entries(DIR_PATTERNS)) {
    const matches = markers.filter(m => dirSet.has(m));
    if (matches.length >= 2) patterns.push(pattern);
  }
  return patterns;
}

function countCrossRefs(rootDir: string, modules: string[]): number {
  let refs = 0, total = 0;
  for (const mod of modules) {
    const dir = join(rootDir, mod);
    // Check csproj ProjectReferences
    try {
      const files = readdirSync(dir).filter(f => f.endsWith(".csproj"));
      for (const f of files) {
        const content = readFileSync(join(dir, f), "utf-8");
        const matches = content.match(/ProjectReference/g);
        if (matches) { refs += matches.length; total++; }
      }
    } catch {}
    // Check package.json workspace refs
    const pkgPath = join(dir, "package.json");
    if (existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(readFileSync(pkgPath, "utf-8"));
        const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
        for (const dep of Object.keys(allDeps)) {
          if (allDeps[dep]?.startsWith("workspace:")) refs++;
        }
        total++;
      } catch {}
    }
  }
  return total > 0 ? Math.min(1, refs / (total * 3)) : 0;
}

export function scanProject(projectPath: string): ProjectScan {
  const projectName = projectPath.split("/").pop() || "unknown";
  const entries = readdirSync(projectPath);

  // Phase 1: Discover modules
  const modules: string[] = [];
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry) || entry.startsWith(".")) continue;
    const full = join(projectPath, entry);
    try { if (statSync(full).isDirectory()) modules.push(entry); } catch {}
  }

  // Phase 2: Detect stack
  const allSkills = new Set<string>();
  // Root-level detection
  for (const s of detectSkillsFromPkgJson(projectPath)) allSkills.add(s);
  for (const s of detectConfigSkills(projectPath)) allSkills.add(s);
  // Module-level detection
  for (const mod of modules) {
    const modDir = join(projectPath, mod);
    for (const s of detectSkillsFromPkgJson(modDir)) allSkills.add(s);
    for (const s of detectSkillsFromCsproj(modDir)) allSkills.add(s);
    for (const s of detectConfigSkills(modDir)) allSkills.add(s);
  }

  // Phase 3: Architecture patterns
  const archPatterns = detectArchPatterns(modules);
  for (const p of archPatterns) allSkills.add(p);

  // Phase 4: Derive outputs

  // Skills: start unproven at mu=0.30, P=0.04
  const skills: Record<string, KalmanTrait> = {};
  for (const s of allSkills) {
    skills[s] = { mu: 0.30, P: 0.04, negStreak: 0 };
  }

  // Shape
  const breadth = Math.min(1, modules.length / 8);
  let depth = 0;
  if (archPatterns.includes("cqrs")) depth += 0.2;
  if (archPatterns.includes("ddd")) depth += 0.15;
  if (allSkills.has("efcore") || allSkills.has("mediatr")) depth += 0.1;
  if (allSkills.has("docker")) depth += 0.1;
  if (allSkills.has("ci-cd")) depth += 0.05;
  depth = Math.min(1, depth);
  const coupling = countCrossRefs(projectPath, modules);
  const shape: [number, number, number] = [
    +breadth.toFixed(2), +depth.toFixed(2), +coupling.toFixed(2)
  ];

  // Hue via domain weights from detected skills
  const domainWeights: Record<string, number> = {};
  const SKILL_DOMAIN: Record<string, string> = {
    typescript: "front", react: "front", vue: "front", svelte: "front",
    "astro-5": "front", nextjs: "front", pixijs: "front", threejs: "front",
    tailwind: "front", "frontend-design": "front", vite: "front",
    dotnet: "back", csharp: "back", express: "back", fastify: "back",
    efcore: "back", mediatr: "back",
    python: "back", bun: "back", orpc: "back",
    arangodb: "data", postgres: "data", redis: "data",
    drizzle: "data", prisma: "data", zod: "data",
    docker: "sys", "cloudflare-workers": "sys", "ci-cd": "sys",
    cqrs: "arch", ddd: "arch", monorepo: "arch",
    xunit: "test", nunit: "test",
  };
  for (const s of allSkills) {
    const domain = SKILL_DOMAIN[s] || "gen";
    domainWeights[domain] = (domainWeights[domain] || 0) + 1;
  }

  // Import computeHue dynamically to avoid circular dep — use inline calc
  const DOMAIN_HUE: Record<string, number> = {
    sys: 0, data: 45, test: 90, back: 135, front: 180, arch: 225, gen: 270, debug: 315,
  };
  let hueX = 0, hueY = 0, totalW = 0;
  for (const [domain, weight] of Object.entries(domainWeights)) {
    const angle = DOMAIN_HUE[domain] ?? 270;
    const rad = (angle * Math.PI) / 180;
    hueX += Math.cos(rad) * weight;
    hueY += Math.sin(rad) * weight;
    totalW += weight;
  }
  let hue = 0;
  if (totalW > 0) {
    hue = (Math.atan2(hueY, hueX) * 180) / Math.PI;
    if (hue < 0) hue += 360;
    hue = Math.round(hue);
  }

  // Tensions
  const tensions: string[] = [];
  if (entries.includes("_archive")) tensions.push("legacy-vs-modern");
  const serviceCount = modules.filter(m =>
    m.toLowerCase().includes("service") || m.toLowerCase().includes("api") || m.toLowerCase().includes("server")
  ).length;
  if (serviceCount >= 2 || archPatterns.includes("monorepo")) tensions.push("monolith-vs-distributed");
  const langCount = [
    allSkills.has("typescript") || allSkills.has("react") || allSkills.has("svelte"),
    allSkills.has("dotnet") || allSkills.has("csharp"),
    allSkills.has("python"),
  ].filter(Boolean).length;
  if (langCount >= 3) tensions.push("polyglot-complexity");

  return { skills, shape, hue, tensions, modules, projectName };
}

export const PROJECT_IDENTITY_TEMPLATE = (name: string, scan: ProjectScan) =>
  `# ${name}

Born from: ${scan.projectName}
Modules: ${scan.modules.join(", ")}

## voice\n\n\n## values\n\n\n## likes\n\n\n## dislikes\n\n\n## approach\n\n\n## edges\n\n\n## steward notes
- ${new Date().toISOString().split("T")[0]}: birthed from project scan. Skills at .30+-0.20 — prove them through work.
`;
