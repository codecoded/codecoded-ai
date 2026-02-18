import type { APIRoute } from 'astro';
import { existsSync } from 'fs';
import { resolve, join } from 'path';
import { homedir } from 'os';

const AGENT_DIR = resolve(homedir(), '.claude', 'anima');
const CLI = resolve(homedir(), '.claude', 'skills', 'anima', 'anima.ts');

export const POST: APIRoute = async ({ request }) => {
  const { agent, hsl, note, shape, aim } = await request.json();

  if (!agent || !hsl) {
    return new Response(JSON.stringify({ error: 'agent and hsl required' }), { status: 400 });
  }

  const agentDir = join(AGENT_DIR, agent);
  if (!existsSync(join(agentDir, 'agent.anima'))) {
    return new Response(JSON.stringify({ error: 'agent not found' }), { status: 404 });
  }

  const args = ['run', CLI, 'breathe', '--agent', agent, '--hsl', hsl];
  if (note) args.push('--note', note);
  if (shape) args.push('--shape', shape);
  if (aim) args.push('--aim', aim);

  try {
    const proc = Bun.spawn(args, { stdout: 'pipe', stderr: 'pipe' });
    const exit = await proc.exited;
    const stdout = await new Response(proc.stdout).text();

    if (exit !== 0) {
      const stderr = await new Response(proc.stderr).text();
      return new Response(JSON.stringify({ error: stderr || 'breath failed' }), { status: 500 });
    }

    const breathMatch = stdout.match(/breath\s+(\d+)/i);
    return new Response(JSON.stringify({ ok: true, breath: breathMatch ? +breathMatch[1] : null }), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (e: any) {
    return new Response(JSON.stringify({ error: e.message }), { status: 500 });
  }
};
