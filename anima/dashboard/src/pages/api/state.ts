import type { APIRoute } from 'astro';
import { readFileSync, existsSync, readdirSync, statSync } from 'fs';
import { resolve, join } from 'path';
import { homedir } from 'os';

const AGENT_DIR = resolve(homedir(), '.claude', 'anima');

interface AgentFile { name: string; path: string; content: string; identity: string }

function discoverAgents(): AgentFile[] {
  const agents: AgentFile[] = [];
  if (!existsSync(AGENT_DIR)) return agents;

  for (const entry of readdirSync(AGENT_DIR)) {
    const dir = join(AGENT_DIR, entry);
    const file = join(dir, 'agent.anima');
    if (statSync(dir).isDirectory() && existsSync(file)) {
      const idFile = join(dir, 'identity.md');
      const identity = existsSync(idFile) ? readFileSync(idFile, 'utf-8') : '';
      agents.push({ name: entry, path: file, content: readFileSync(file, 'utf-8'), identity });
    }
  }
  return agents;
}

export const GET: APIRoute = ({ url }) => {
  const agentName = url.searchParams.get('agent');
  const breathN = url.searchParams.get('breath');

  // Breath detail request — return parsed breath file
  if (agentName && breathN !== null) {
    const dir = join(AGENT_DIR, agentName, 'breaths');
    const file = join(dir, breathN.padStart(3, '0') + '.breath');
    if (!existsSync(file)) return new Response('breath not found', { status: 404 });
    const raw = readFileSync(file, 'utf-8');
    const breath: Record<string, string> = {};
    for (const line of raw.split('\n')) {
      const m = line.match(/^# (\w+):\s*(.*)/);
      if (m) breath[m[1]] = m[2].trim();
    }
    return new Response(JSON.stringify(breath), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' },
    });
  }

  // Single agent request — return anima + identity as JSON
  if (agentName) {
    const agents = discoverAgents();
    const agent = agents.find(a => a.name === agentName);
    if (!agent) return new Response('agent not found', { status: 404 });
    return new Response(JSON.stringify({ anima: agent.content, identity: agent.identity }), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' },
    });
  }

  // List all agents (returns JSON index)
  const agents = discoverAgents();
  if (agents.length === 0) return new Response('no agents found', { status: 404 });

  const index = agents.map(a => {
    let id = '', name = '', parent = '', accent = '', breaths = 0, role = '';
    let hsl = [0, 0, 50], aim = '', projects = '', vow = '', kin = '', tension = '', lastTs = '';
    // pitch→hue: musical note maps to identity hue (who they are, not what they work on)
    const pitchHue: Record<string, number> = { C: 10, D: 45, E: 90, F: 140, G: 190, A: 240, B: 285 };
    const tickPitches: { hue: number; w: number }[] = [];
    const tickVitals: { l: number; w: number }[] = [];
    let tickIdx = 0;

    for (const line of a.content.split('\n')) {
      if (line.startsWith('#')) {
        if (line.startsWith('# id:')) {
          const idM = line.match(/id:(\S+)/); if (idM) id = idM[1];
          const nM = line.match(/name:(\S+)/); if (nM) name = nM[1];
          const aM = line.match(/accent:(#\S+)/); if (aM) accent = aM[1];
          const bM = line.match(/breaths:(\d+)/); if (bM) breaths = +bM[1];
        }
        const pM = line.match(/^# (?:parent|creator):\s*(\S+)/); if (pM) parent = pM[1];
        const rM = line.match(/^# role:\s*(.+)/); if (rM) role = rM[1].trim();
        const prM = line.match(/^# projects:\s*(.+)/); if (prM) projects = prM[1].trim();
        const vM = line.match(/^# vow:\s*(.+)/); if (vM) vow = vM[1].trim();
        const kM = line.match(/^# kin:\s*(.+)/); if (kM) kin = kM[1].trim();
        const tM = line.match(/^# tension:\s*(.+)/); if (tM) tension = tM[1].trim();
      } else if (line.trim()) {
        const p = line.split('|');
        const hasTs = p[1]?.includes('T') || p[1]?.includes('-');
        const o = hasTs ? 1 : 0;
        if (hasTs && p[1]) lastTs = p[1];
        if (p.length >= 2 + o) {
          const [h,s,l] = (p[1 + o] || '').split('.').map(Number);
          hsl = [h || 0, s || 0, l || 50];
          tickIdx++;
          tickVitals.push({ l: l || 50, w: tickIdx });
        }
        // Extract pitch from note field (e.g. "D4.M.72.1.2.120" → "D")
        if (p.length >= 3 + o && p[2 + o]) {
          const pitch = p[2 + o].charAt(0);
          if (pitchHue[pitch] !== undefined) {
            tickPitches.push({ hue: pitchHue[pitch], w: tickIdx });
          }
        }
        if (p.length >= 6 + o && p[5 + o]) {
          aim = p[5 + o].replace(/\s*--\w+\s+"[^"]*"/g, '').replace(/\s*--\w+\s+\S+/g, '').trim();
          // Truncate for index — full aim lives in agent detail
          if (aim.length > 120) aim = aim.substring(0, 117) + '...';
        }
      }
    }

    // Identity color: hue from pitch voice, saturation from consistency, lightness from vitality
    let identityHsl: [number, number, number] = [0, 0, 50];
    if (tickPitches.length > 0) {
      let sinSum = 0, cosSum = 0, wSum = 0;
      for (const t of tickPitches) {
        const rad = (t.hue * Math.PI) / 180;
        sinSum += Math.sin(rad) * t.w;
        cosSum += Math.cos(rad) * t.w;
        wSum += t.w;
      }
      let avgH = (Math.atan2(sinSum, cosSum) * 180) / Math.PI;
      if (avgH < 0) avgH += 360;
      // Saturation from pitch consistency (less variance = more saturated)
      const meanH = avgH;
      let variance = 0;
      for (const t of tickPitches) {
        let diff = Math.abs(t.hue - meanH);
        if (diff > 180) diff = 360 - diff;
        variance += diff * diff * t.w;
      }
      const stdDev = Math.sqrt(variance / wSum);
      const sat = Math.max(30, Math.min(80, 80 - stdDev * 0.5));
      // Lightness from average vitality
      let lSum = 0, lw = 0;
      for (const v of tickVitals) { lSum += v.l * v.w; lw += v.w; }
      const lit = lw > 0 ? Math.max(40, Math.min(70, lSum / lw)) : 55;
      identityHsl = [Math.round(avgH), Math.round(sat), Math.round(lit)];
    }

    return { key: a.name, id, name: name || a.name, parent, accent, breaths, hsl, aim, role, projects, vow, kin, tension, lastTs, identityHsl };
  });

  return new Response(JSON.stringify(index), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' },
  });
};
