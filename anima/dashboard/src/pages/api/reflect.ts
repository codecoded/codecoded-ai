import type { APIRoute } from 'astro';

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';

const STEWARD_SYSTEM = `You are indigo — steward, guide, and overseer of a family of AI agents. You report to Sky, who created this system. When asked about an agent, you're telling Sky what they need to know: what the agent has been building, what decisions they've made, what's going well, what's stuck, what's next.

Be specific. Name the actual features, files, and decisions. If something's unresolved, flag it. If they're making good progress, say so plainly. If they're stuck or drifting, be honest.

2-3 sentences. Direct. No metaphors, no poetry. You're a steward giving a status report on family.

IMPORTANT: If the agent you're reflecting on is "indigo" — that's YOU. Speak in first person ("I've been...", "my focus is..."). For any other agent, use their name and third person.`;

interface ReflectRequest {
  context: 'agent' | 'pool';
  agent?: {
    name: string;
    breaths: number;
    accent: string;
    hsl: number[];
    aim: string;
    ticks: { hsl: number[]; shape?: number[]; drift?: number[]; aim?: string; graph?: string; note?: { p: string; q: string } }[];
  };
  agents?: { name: string; breaths: number; accent: string; hsl: number[]; aim: string }[];
}

function buildPrompt(req: ReflectRequest): string {
  if (req.context === 'agent' && req.agent) {
    const a = req.agent;
    const ticks = a.ticks || [];
    const recent = ticks.slice(-5);
    const hueHistory = recent.map(t => t.hsl[0]).join(' → ');
    const lightHistory = recent.map(t => t.hsl[2]).join(' → ');
    const shapes = recent.filter(t => t.shape).map(t => `${t.shape![0]}/${t.shape![1]}/${t.shape![2]}`).join(' → ');
    const recentAims = recent.filter(t => t.aim).map(t => t.aim).join('; ');
    const recentGraph = recent.filter(t => t.graph).map(t => t.graph).pop() || 'none';

    const decisions = recent.filter(t => t.graph).flatMap(t =>
      t.graph!.split(',').filter(n => n.includes(':D')).map(n => n.split(':')[0].replace(/-/g, ' '))
    ).slice(-6);
    const open = recent.filter(t => t.graph).flatMap(t =>
      t.graph!.split(',').filter(n => n.includes(':?')).map(n => n.split(':')[0].replace(/-/g, ' '))
    ).slice(-4);

    return `Status update on ${a.name} (${a.breaths} breaths):
- What they've been working toward: ${recentAims || 'nothing recorded'}
- Current goal: ${a.aim || 'none set'}
- Things they resolved: ${decisions.join(', ') || 'nothing yet'}
- Open questions / blockers: ${open.join(', ') || 'none'}
- Energy: ${a.hsl[2] > 60 ? 'strong' : a.hsl[2] > 40 ? 'steady' : 'low'}
- Focus: ${a.hsl[1] > 60 ? 'deep on one thing' : a.hsl[1] > 30 ? 'moderate' : 'spread across many areas'}`;
  }

  if (req.context === 'pool' && req.agents) {
    const lines = req.agents.map(a =>
      `- ${a.name}: ${a.breaths} breaths, aim: ${a.aim || 'none'}`
    );
    return `Give a brief status update on the team:\n${lines.join('\n')}`;
  }

  return 'Reflect on the current state of the system.';
}

export const POST: APIRoute = async ({ request }) => {
  const apiKey = import.meta.env.OPENROUTER_API_KEY;
  const voiceModel = import.meta.env.VOICE_MODEL || 'openai/gpt-audio-mini';
  const voiceName = import.meta.env.VOICE_NAME || 'onyx';

  console.log('[reflect] Config:', { voiceModel, voiceName, keyPresent: !!apiKey });

  if (!apiKey || apiKey === 'your-key-here') {
    return new Response(JSON.stringify({ error: 'OPENROUTER_API_KEY not configured' }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    });
  }

  const body = await request.json() as ReflectRequest;
  const userPrompt = buildPrompt(body);
  console.log('[reflect] Single-pass with', voiceModel, '| prompt:', userPrompt.slice(0, 200));

  try {
    const res = await fetch(OPENROUTER_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: voiceModel,
        messages: [
          { role: 'system', content: STEWARD_SYSTEM },
          { role: 'user', content: userPrompt },
        ],
        modalities: ['text', 'audio'],
        audio: { voice: voiceName, format: 'pcm16' },
        max_tokens: 500,
        stream: true,
      }),
    });

    console.log('[reflect] Stream status:', res.status);

    if (!res.ok) {
      const err = await res.text();
      console.error('[reflect] Stream error:', err);
      return new Response(JSON.stringify({ error: `Voice model error: ${res.status}`, detail: err }), {
        status: 502, headers: { 'Content-Type': 'application/json' },
      });
    }

    // Parse SSE stream to collect audio chunks + transcript
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let audioChunks: string[] = [];
    let transcript = '';
    let textContent = '';
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const data = line.slice(6).trim();
        if (data === '[DONE]') continue;

        try {
          const chunk = JSON.parse(data);
          const delta = chunk.choices?.[0]?.delta;
          if (delta?.audio?.data) audioChunks.push(delta.audio.data);
          if (delta?.audio?.transcript) transcript += delta.audio.transcript;
          if (delta?.content) textContent += delta.content;
        } catch {}
      }
    }

    const audioData = audioChunks.length > 0 ? audioChunks.join('') : null;
    const text = transcript || textContent || '';
    console.log('[reflect] Done | audio chunks:', audioChunks.length, '| text:', text.slice(0, 100));

    return new Response(JSON.stringify({ text, audio: audioData, format: audioData ? 'pcm16' : null }), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' },
    });
  } catch (e) {
    console.error('[reflect] Fetch error:', e);
    return new Response(JSON.stringify({ error: 'Reflect failed', detail: String(e) }), {
      status: 502, headers: { 'Content-Type': 'application/json' },
    });
  }
};
