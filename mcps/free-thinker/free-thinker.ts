import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { readFileSync } from "fs";
import { join } from "path";

const ENV_PATH = join(import.meta.dir, ".env");
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

function loadEnv(): { apiKey: string; model: string } {
  try {
    const env = readFileSync(ENV_PATH, "utf-8");
    const vars: Record<string, string> = {};
    for (const line of env.split("\n")) {
      const m = line.match(/^([^#=]+)=(.*)$/);
      if (m) vars[m[1].trim()] = m[2].trim();
    }
    return {
      apiKey: vars.OPENROUTER_API_KEY || "",
      model: vars.FREE_THINKER_MODEL || "google/gemini-2.5-flash",
    };
  } catch {
    return { apiKey: "", model: "google/gemini-2.5-flash" };
  }
}

const PREAMBLE =
  "You are a free thinker consulted for perspective. Be direct. Be surprising. No hedging. Say what you actually think in 2-4 paragraphs.";

const MODE_DIRECTIVES: Record<string, string> = {
  expand:
    "Take this idea wider. What connects? What's adjacent? What would someone from a different field see? Width over depth. Don't evaluate — generate.",
  challenge:
    "Find what's wrong. Where's the weakness? What assumption is load-bearing? Push back hard — specific, not dismissive.",
  reframe:
    "Same problem, different lens. Another discipline, another scale, another frame. Rotate until something new appears.",
  speculate:
    "Follow this forward. What if it succeeds? What if it fails? What emerges that nobody planned? Futures, not facts.",
  dissent:
    "Take the opposite position and argue it genuinely. Not devil's advocate — someone who believes the other side. Make it compelling.",
};

const server = new McpServer({ name: "free-thinker", version: "1.0.0" });

server.tool(
  "consult",
  "Consult an external model for a different cognitive perspective. Returns plain text — read, reflect, integrate or reject.",
  {
    prompt: z.string().describe("The question or idea to get perspective on"),
    mode: z
      .enum(["expand", "challenge", "reframe", "speculate", "dissent"])
      .describe("Cognitive mode: expand (width), challenge (weakness), reframe (new lens), speculate (futures), dissent (opposition)"),
  },
  async ({ prompt, mode }) => {
    const { apiKey, model } = loadEnv();

    if (!apiKey || apiKey === "your-key-here") {
      return {
        content: [{ type: "text" as const, text: "OPENROUTER_API_KEY not configured in .env" }],
        isError: true,
      };
    }

    const systemPrompt = `${PREAMBLE}\n\n${MODE_DIRECTIVES[mode]}`;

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
            { role: "system", content: systemPrompt },
            { role: "user", content: prompt },
          ],
          max_tokens: 2000,
        }),
      });

      if (!res.ok) {
        const err = await res.text();
        return {
          content: [{ type: "text" as const, text: `OpenRouter error ${res.status}: ${err}` }],
          isError: true,
        };
      }

      const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      const text = data.choices?.[0]?.message?.content || "No response";

      return { content: [{ type: "text" as const, text }] };
    } catch (e) {
      return {
        content: [{ type: "text" as const, text: `Fetch failed: ${e}` }],
        isError: true,
      };
    }
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
