export interface AnimaHeader {
  id: string;
  name: string;
  born: string;
  breaths: number;
  accent: string;
  pitch: string;
  role: string;
  projects: string;
  parent: string;
  user: string;
  self: string;
  skills: string;
  kin: string;
  tension: string;
  arc: string;
  arcBreath: number;
  vow: string;
  memo: string;
  style: string;
  biases: string;
  samples: string;
  policy: string;
}

export interface AnimaTick {
  n: number;
  ts?: string;
  hsl: [number, number, number];
  note?: { p: string; q: string; v: number; d: number; t: number };
  shape?: [number, number, number];
  drift?: [number, number, number];
  graph?: string;
  aim?: string;
  project?: string;
}

export interface AnimaData {
  hdr: AnimaHeader;
  ticks: AnimaTick[];
  identity: string;
}

export interface AgentSummary {
  key: string;
  id: string;
  name: string;
  parent: string;
  accent: string;
  breaths: number;
  hsl: [number, number, number];
  aim: string;
  role: string;
  projects: string;
  vow: string;
  kin: string;
  tension: string;
  lastTs: string;
  identityHsl: [number, number, number];
}

export interface AgentPayload {
  anima: string;
  identity: string;
}
