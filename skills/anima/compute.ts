import type { BreathSignals, AgentState } from "./core";

const DOMAIN_WHEEL: Record<string, number> = {
  sys: 0, infra: 0, devops: 0,
  data: 45, database: 45, api: 45,
  test: 90, qa: 90, validation: 90,
  back: 135, backend: 135, logic: 135, services: 135,
  front: 180, frontend: 180, ui: 180, css: 180, styling: 180, components: 180,
  arch: 225, architecture: 225, planning: 225, design: 225,
  gen: 270, creative: 270, ai: 270, generative: 270,
  debug: 315, debugging: 315, fixing: 315, recovery: 315,
};

const CHORD_MAP: Record<string, string> = {
  building: "M", creating: "M", adding: "M",
  debugging: "m", fixing: "m",
  stuck: "d", blocked: "d",
  refactoring: "7", restructuring: "7",
  exploring: "M", planning: "M",
};

const NOTES = ["C", "D", "E", "F", "G", "A", "B"];

function findClosestDomain(topic: string): number {
  const lower = topic.toLowerCase();
  if (DOMAIN_WHEEL[lower] !== undefined) return DOMAIN_WHEEL[lower];
  for (const [key, angle] of Object.entries(DOMAIN_WHEEL)) {
    if (lower.includes(key) || key.includes(lower)) return angle;
  }
  return 180;
}

export function computeHue(topics: Record<string, number>): number {
  let hueX = 0, hueY = 0, totalWeight = 0;
  for (const [topic, weight] of Object.entries(topics)) {
    const rad = (findClosestDomain(topic) * Math.PI) / 180;
    hueX += Math.cos(rad) * weight;
    hueY += Math.sin(rad) * weight;
    totalWeight += weight;
  }
  if (totalWeight === 0) return 0;
  let hue = (Math.atan2(hueY, hueX) * 180) / Math.PI;
  if (hue < 0) hue += 360;
  return Math.round(hue);
}

export function computeSaturation(topics: Record<string, number>): number {
  const values = Object.values(topics);
  if (values.length === 0) return 0;
  const total = values.reduce((a, b) => a + b, 0);
  if (total === 0) return 0;
  return Math.round((Math.max(...values) / total) * 100);
}

export function computeLightness(resolution: string, prevLightness?: number, lastBreathTs?: string): number {
  const base = resolution === "completed" ? 65 : resolution === "partial" ? 50 : 35;
  let decayed = prevLightness ?? base;
  if (prevLightness !== undefined && lastBreathTs) {
    const days = (Date.now() - new Date(lastBreathTs).getTime()) / (1000 * 60 * 60 * 24);
    decayed = Math.max(20, prevLightness - days * 2);
  }
  return Math.round(decayed * 0.4 + base * 0.6);
}

export function computeNote(project: string, pitchMap: Record<string, string>): string {
  if (!pitchMap[project]) {
    const usedNotes = new Set(Object.values(pitchMap));
    pitchMap[project] = NOTES.find((n) => !usedNotes.has(n)) ?? NOTES[Object.keys(pitchMap).length % NOTES.length];
  }
  return pitchMap[project] + "4";
}

export function computeChord(action: string): string {
  return CHORD_MAP[action.toLowerCase()] ?? "M";
}

export function computeVelocity(tools: Record<string, number>): number {
  const total = Object.values(tools).reduce((a, b) => a + b, 0);
  return Math.min(127, Math.max(20, Math.round(total * 3)));
}

export function computeDuration(tools: Record<string, number>): number {
  const total = Object.values(tools).reduce((a, b) => a + b, 0);
  return Math.min(2.0, Math.max(0.1, +(total / 20).toFixed(1)));
}

export function computeTempo(files: string[], tools: Record<string, number>): number {
  const edits = tools["Edit"] ?? 0;
  const reads = tools["Read"] ?? 0;
  const ratio = reads > 0 ? edits / reads : 1;
  return Math.min(180, Math.max(40, Math.round(60 + ratio * 40)));
}

export function computeShape(files: string[], tools: Record<string, number>): [number, number, number] {
  const dirs = new Set(files.map((f) => f.split("/").slice(0, -1).join("/")));
  const breadth = Math.min(1, dirs.size / 10);
  const deepKw = ["lib", "core", "utils", "db", "server", "middleware", "services"];
  const surfaceKw = ["pages", "components", "layouts", "styles", "public", "assets"];
  let depthScore = 0.5;
  for (const f of files) {
    const lower = f.toLowerCase();
    if (deepKw.some((k) => lower.includes(k))) depthScore += 0.1;
    if (surfaceKw.some((k) => lower.includes(k))) depthScore -= 0.1;
  }
  const depth = Math.min(1, Math.max(0, depthScore));
  const edits = tools["Edit"] ?? 0;
  const coupling = files.length > 0 ? Math.min(1, edits / (files.length * 3)) : 0;
  return [+breadth.toFixed(1), +depth.toFixed(1), +coupling.toFixed(1)];
}

export function buildGraphString(signals: BreathSignals): string {
  const nodes: string[] = [];
  for (const d of signals.decisions) nodes.push(`${d}:D`);
  for (const o of signals.open) nodes.push(`${o}:?`);
  return nodes.join(",");
}

export function detectProject(files: string[]): string {
  if (files.length === 0) return "default";
  // Vote on the top-level project directory across all files
  const votes: Record<string, number> = {};
  const skip = new Set(["src", "lib", "node_modules", "dist", "build", "public", "."]);
  for (const f of files) {
    const segs = f.split("/").filter(Boolean);
    const proj = segs.find(s => !skip.has(s));
    if (proj) votes[proj] = (votes[proj] || 0) + 1;
  }
  const top = Object.entries(votes).sort((a, b) => b[1] - a[1])[0];
  return top ? top[0] : "default";
}

function hasTimestamp(parts: string[]): boolean {
  return parts.length >= 2 && /^\d{4}-\d{2}-\d{2}T/.test(parts[1]);
}

export function compressTiers(lines: string[], hotSize = 5, warmSize = 20): string[] {
  const result: string[] = [];
  const total = lines.length;
  for (let i = 0; i < total; i++) {
    const age = total - i;
    const parts = lines[i].split("|");
    const o = hasTimestamp(parts) ? 1 : 0;
    // cold: sensory only (b|ts?|hsl|note|shape)
    if (age > warmSize) result.push(parts.slice(0, 4 + o).join("|"));
    // warm: + graph (b|ts?|hsl|note|shape|graph)
    else if (age > hotSize) result.push(parts.slice(0, 5 + o).join("|"));
    else result.push(lines[i]);
  }
  return result;
}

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
  const momentum = total > 0 ? (decisions - opens) / total : 0;

  // Tempo from last note
  const lastParts = lines[lines.length - 1].split("|");
  const noteIdx = /^\d{4}-\d{2}-\d{2}T/.test(lastParts[1] || "") ? 3 : 2;
  const note = lastParts[noteIdx] || "";
  const tempoStr = note.split(".").pop() || "100";
  const tempo = Number(tempoStr) || 100;
  const tempoNorm = Math.max(-1, Math.min(1, (tempo - 100) / 80));

  return Math.max(-1, Math.min(1, 0.4 * vitalityTrend + 0.35 * momentum + 0.25 * tempoNorm));
}

/**
 * Orientation: -1 (self-focused/blunt) to 1 (other-focused/relational)
 * Derived from: role, kin strength, care trait, active tension count
 */
export function computeOrientation(state: AgentState): number {
  const roleBonus = state.role === "steward" ? 0.25 : 0;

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
  const kinFactor = kinCount > 0 ? Math.min(1, kinSum / (kinCount * 5)) : 0;

  let careFactor = 0;
  if (state.selfProfile) {
    const careMatch = state.selfProfile.match(/care=\.(\d+)/);
    if (careMatch) careFactor = Number("0." + careMatch[1]) || 0;
  }

  let tensionCount = 0;
  if (state.tensionProfile) {
    tensionCount = state.tensionProfile.split(",").filter(t => t.trim()).length;
  }
  const tensionFactor = Math.min(1, tensionCount / 8);

  return Math.max(-1, Math.min(1, roleBonus + 0.3 * kinFactor + 0.3 * careFactor - 0.4 * tensionFactor));
}
