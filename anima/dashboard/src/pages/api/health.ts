import type { APIRoute } from 'astro';
import { readFileSync, existsSync, readdirSync, statSync } from 'fs';
import { resolve, join } from 'path';
import { homedir } from 'os';

const AGENT_DIR = resolve(homedir(), '.claude', 'anima');

const W_U = 0.30, W_N = 0.25, W_T = 0.15, W_D = 0.15, W_S = 0.15;
const T_MAX = 10, D_MAX = 0.3, S_MAX = 48;

interface AgentHealth {
  agent: string;
  score: number;
  reasons: string[];
  action: 'none' | 'internal' | 'proactive';
}

function parseKalman(profile: string): { sigma: number; negStreak: number }[] {
  if (!profile) return [];
  return profile.split(',').map(entry => {
    const m = entry.match(/([^=]+)=\.?(\d+)±\.?(\d+)(?:~(\d+))?/);
    if (!m) return { sigma: 0, negStreak: 0 };
    return { sigma: +('0.' + m[3]), negStreak: m[4] ? +m[4] : 0 };
  });
}

function computeHealth(name: string): AgentHealth | null {
  const file = join(AGENT_DIR, name, 'agent.anima');
  if (!existsSync(file)) return null;
  const content = readFileSync(file, 'utf-8');
  const lines = content.split('\n');

  let selfProfile = '', tensionProfile = '', lastTs = '', breaths = 0;
  const hslHistory: [number, number, number][] = [];

  for (const line of lines) {
    if (line.startsWith('#')) {
      const sM = line.match(/^# self: (.+)/); if (sM) selfProfile = sM[1];
      const tM = line.match(/^# tension: (.+)/); if (tM) tensionProfile = tM[1];
      const bM = line.match(/breaths:(\d+)/); if (bM) breaths = +bM[1];
    } else if (line.trim()) {
      const p = line.split('|');
      const hasTs = p[1]?.includes('T');
      const o = hasTs ? 1 : 0;
      if (hasTs && p[1]) lastTs = p[1];
      if (p.length >= 2 + o) {
        const [h, s, l] = (p[1 + o] || '').split('.').map(Number);
        hslHistory.push([h || 0, s || 0, l || 50]);
      }
    }
  }

  const reasons: string[] = [];

  // Uncertainty: max sigma across self traits
  const traits = parseKalman(selfProfile);
  let maxSigma = 0;
  for (const t of traits) if (t.sigma > maxSigma) maxSigma = t.sigma;
  const u = Math.min(1, maxSigma / 0.15);
  if (u > 0.5) reasons.push(`uncertainty: σ=${maxSigma.toFixed(2)}`);

  // Neg-spiral: max negStreak
  let maxNeg = 0;
  for (const t of traits) if (t.negStreak > maxNeg) maxNeg = t.negStreak;
  const n = Math.min(1, maxNeg / 3);
  if (n > 0.5) reasons.push(`neg-streak: ${maxNeg}`);

  // Stale tension: max age
  let maxAge = 0;
  if (tensionProfile) {
    for (const p of tensionProfile.split(',')) {
      const col = p.lastIndexOf(':');
      if (col > 0) { const age = +p.substring(col + 1); if (age > maxAge) maxAge = age; }
    }
  }
  const t = Math.min(1, maxAge / T_MAX);
  if (t > 0.5) reasons.push(`stale-tension: age ${maxAge}`);

  // Drift: HSL change over last 5 breaths
  let drift = 0;
  if (hslHistory.length >= 2) {
    const first = hslHistory[Math.max(0, hslHistory.length - 5)];
    const last = hslHistory[hslHistory.length - 1];
    drift = Math.sqrt(
      ((last[0] - first[0]) / 360) ** 2 +
      ((last[1] - first[1]) / 100) ** 2 +
      ((last[2] - first[2]) / 100) ** 2
    );
  }
  const d = Math.min(1, drift / D_MAX);
  if (d > 0.5) reasons.push(`drift: ${drift.toFixed(2)}`);

  // Silence
  let silenceHours = 0;
  if (lastTs) {
    silenceHours = (Date.now() - new Date(lastTs).getTime()) / 3600000;
  } else if (breaths === 0) {
    silenceHours = S_MAX;
  }
  const s = Math.min(1, silenceHours / S_MAX);
  if (s > 0.5) reasons.push(`silence: ${Math.floor(silenceHours)}h`);

  const score = W_U * u + W_N * n + W_T * t + W_D * d + W_S * s;
  let action: AgentHealth['action'] = 'none';
  if (score > 0.6) action = 'proactive';
  else if (score > 0.35) action = 'internal';

  reasons.splice(3);
  return { agent: name, score: +score.toFixed(3), reasons, action };
}

export const GET: APIRoute = () => {
  if (!existsSync(AGENT_DIR)) {
    return new Response('[]', { headers: { 'Content-Type': 'application/json' } });
  }

  const results: AgentHealth[] = [];
  for (const entry of readdirSync(AGENT_DIR)) {
    const dir = join(AGENT_DIR, entry);
    if (entry === 'library') continue;
    if (statSync(dir).isDirectory() && existsSync(join(dir, 'agent.anima'))) {
      const h = computeHealth(entry);
      if (h) results.push(h);
    }
  }

  return new Response(JSON.stringify(results), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' },
  });
};
