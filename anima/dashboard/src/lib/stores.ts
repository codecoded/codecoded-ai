import { atom, map } from 'nanostores';
import type { AnimaData, AgentSummary } from './types';

// Current agent's full parsed data
export const $agentData = atom<AnimaData | null>(null);

// All agents in the pool
export const $agents = atom<AgentSummary[]>([]);

// Currently selected agent key
export const $currentAgent = atom<string>('');

// Speaking state
export const $speakState = atom<'idle' | 'loading' | 'speaking'>('idle');

// Audio playback state (for play life)
export const $playing = atom(false);
