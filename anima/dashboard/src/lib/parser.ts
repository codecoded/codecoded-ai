import type { AnimaHeader, AnimaData, AnimaTick } from './types';

export function parseAnima(text: string, identity = ''): AnimaData {
  const lines = text.split('\n').filter(l => l.trim());
  const hdr: Partial<AnimaHeader> = {};
  const ticks: AnimaTick[] = [];

  for (const line of lines) {
    if (line.startsWith('#')) {
      let m: RegExpMatchArray | null;
      if (line.startsWith('# id:')) {
        if ((m = line.match(/id:(\S+)/))) hdr.id = m[1];
        if ((m = line.match(/name:(\S+)/))) hdr.name = m[1];
        if ((m = line.match(/born:(\S+)/))) hdr.born = m[1];
        if ((m = line.match(/breaths:(\d+)/))) hdr.breaths = +m[1];
        if ((m = line.match(/accent:(#\S+)/))) hdr.accent = m[1];
      }
      if ((m = line.match(/^# pitch: (.+)/))) hdr.pitch = m[1];
      if ((m = line.match(/^# role:\s*(.+)/))) hdr.role = m[1].trim();
      if ((m = line.match(/^# projects:\s*(.+)/))) hdr.projects = m[1].trim();
      if ((m = line.match(/^# parent:(\S+)/))) hdr.parent = m[1];
      if ((m = line.match(/^# user: (.+)/))) hdr.user = m[1];
      if ((m = line.match(/^# self: (.+)/))) hdr.self = m[1];
      if ((m = line.match(/^# skills: (.+)/))) hdr.skills = m[1];
      if ((m = line.match(/^# kin: (.+)/))) hdr.kin = m[1];
      if ((m = line.match(/^# tension: (.+)/))) hdr.tension = m[1];
      if ((m = line.match(/^# arc: (.+)/))) hdr.arc = m[1];
      if ((m = line.match(/^# arc-breath: (\d+)/))) hdr.arcBreath = +m[1];
      if ((m = line.match(/^# vow: (.+)/))) hdr.vow = m[1];
      if ((m = line.match(/^# memo: (.+)/))) hdr.memo = m[1];
      if ((m = line.match(/^# style: (.+)/))) hdr.style = m[1];
      if ((m = line.match(/^# biases: (.+)/))) hdr.biases = m[1];
      if ((m = line.match(/^# samples: (.+)/))) hdr.samples = m[1];
      if ((m = line.match(/^# policy: (.+)/))) hdr.policy = m[1];
    } else {
      const p = line.split('|');
      if (p.length < 3) continue;
      const t: AnimaTick = { n: +p[0], hsl: [0, 0, 50] };
      // schema: b|ts|hsl|note|shape+drift|graph|aim|project
      const hasTs = p[1]?.includes('T') || p[1]?.includes('-');
      const o = hasTs ? 1 : 0;
      if (hasTs) t.ts = p[1];

      const [h, s, l] = (p[1 + o] || '').split('.').map(Number);
      t.hsl = [h || 0, s || 0, l || 50];

      if (p[2 + o]) {
        const np = p[2 + o].split('.');
        t.note = { p: np[0], q: np[1], v: +np[2] || 0, d: +np[3] || 0, t: +np[4] || 0 };
      }
      if (p[3 + o]) {
        const [sp, dp] = p[3 + o].split('+');
        const [x, y, z] = sp.split('/').map(Number);
        t.shape = [x || 0, y || 0, z || 0];
        if (dp) {
          const [dx, dy, dz] = dp.split('/').map(Number);
          t.drift = [dx || 0, dy || 0, dz || 0];
        }
      }
      if (p[4 + o]) t.graph = p[4 + o];
      if (p[5 + o]) t.aim = p[5 + o].replace(/\s*--\w+\s+"[^"]*"/g, '').replace(/\s*--\w+\s+\S+/g, '').trim();
      if (p[6 + o]) t.project = p[6 + o].trim();
      ticks.push(t);
    }
  }

  return { hdr: hdr as AnimaHeader, ticks, identity };
}

// OKLCH: perceptually uniform color from semantic HSL values
// Saturation (0-100 dominance ratio) → Chroma (0.01-0.29)
// Lightness (0-100) maps directly as percentage
// Hue passes through (OKLCH hue is already more uniform than HSL)
function toChroma(s: number): string {
  return (0.01 + s * 0.0028).toFixed(3);
}

export function oklch(t: AnimaTick): string {
  return `oklch(${t.hsl[2]}% ${toChroma(t.hsl[1])} ${t.hsl[0]})`;
}

export function oklchA(t: AnimaTick, a: number): string {
  return `oklch(${t.hsl[2]}% ${toChroma(t.hsl[1])} ${t.hsl[0]} / ${a})`;
}

// Raw values version (for components building colors from numbers)
export function oklchRaw(h: number, s: number, l: number): string {
  return `oklch(${l}% ${toChroma(s)} ${h})`;
}

export function oklchRawA(h: number, s: number, l: number, a: number): string {
  return `oklch(${l}% ${toChroma(s)} ${h} / ${a})`;
}

export function domainLabel(hue: number, sat: number): string {
  if (sat < 15) return 'omnidomain';
  const domains: [number, string][] = [
    [0, 'systems'], [45, 'data'], [90, 'testing'], [135, 'backend'],
    [180, 'frontend'], [225, 'architecture'], [270, 'generative'], [315, 'debugging'],
  ];
  return domains.reduce((a, b) => Math.abs(b[0] - hue) < Math.abs(a[0] - hue) ? b : a)[1];
}

export function focusLabel(sat: number): string {
  return sat > 60 ? 'focused' : sat > 30 ? 'moderate' : 'diffuse';
}

export function vitalityLabel(lit: number): string {
  return lit > 60 ? 'vital' : lit > 40 ? 'stable' : 'fading';
}

export function cleanAim(aim: string): string {
  return aim.replace(/\s*--\w+\s+\S+/g, '').trim();
}

export function slugToLabel(slug: string): string {
  return slug.replace(/-/g, ' ');
}
