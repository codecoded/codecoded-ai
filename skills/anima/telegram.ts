/**
 * Telegram duplex communication for Anima agents.
 * Handles: sending findings, receiving replies, polling, thread routing, bot commands.
 */

import { existsSync, readFileSync, writeFileSync, unlinkSync, statSync } from "fs";
import { spawn } from "child_process";
import { join } from "path";
import {
  AGENT_DIR, loadState, localTs, resolveAgentName, listAgentNames,
} from "./core";
import { computeHealth, computeWarnings } from "./steward";

// --- Config & thread state ---

interface TelegramConfig { botToken: string; chatId: number; lastUpdateId?: number }
interface TgThreads { [messageId: string]: string }

const TG_CONFIG_PATH = join(AGENT_DIR, "telegram.json");
const TG_THREADS_PATH = join(AGENT_DIR, "telegram-threads.json");
const REFLECT_COOLDOWN_MS = 4 * 60 * 60 * 1000;
const REPLY_COOLDOWN_MS = 60 * 1000;
const replyLocks: Record<string, number> = {};

export function loadTelegramConfig(): TelegramConfig | null {
  if (!existsSync(TG_CONFIG_PATH)) return null;
  try { return JSON.parse(readFileSync(TG_CONFIG_PATH, "utf-8")); } catch { return null; }
}

function saveTelegramConfig(cfg: TelegramConfig) {
  writeFileSync(TG_CONFIG_PATH, JSON.stringify(cfg, null, 2));
}

function loadThreads(): TgThreads {
  if (!existsSync(TG_THREADS_PATH)) return {};
  try { return JSON.parse(readFileSync(TG_THREADS_PATH, "utf-8")); } catch { return {}; }
}

export function saveThread(messageId: number, agentName: string) {
  const threads = loadThreads();
  threads[String(messageId)] = agentName;
  const keys = Object.keys(threads);
  if (keys.length > 100) {
    for (const k of keys.slice(0, keys.length - 100)) delete threads[k];
  }
  writeFileSync(TG_THREADS_PATH, JSON.stringify(threads));
}

function resolveThreadAgent(replyToMessageId: number): string | null {
  const threads = loadThreads();
  return threads[String(replyToMessageId)] || null;
}

// --- Sending ---

export async function sendTelegram(text: string, parseMode: "Markdown" | "HTML" = "Markdown", replyTo?: number): Promise<number | null> {
  const cfg = loadTelegramConfig();
  if (!cfg) return null;
  try {
    const body: any = { chat_id: cfg.chatId, text, parse_mode: parseMode };
    if (replyTo) body.reply_to_message_id = replyTo;
    const res = await fetch(`https://api.telegram.org/bot${cfg.botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) return null;
    const data = await res.json() as any;
    return data.result?.message_id || null;
  } catch { return null; }
}

export async function notifyTelegram(text: string, parseMode: "Markdown" | "HTML" = "Markdown"): Promise<boolean> {
  return (await sendTelegram(text, parseMode)) !== null;
}

// --- Cooldown helper ---

export function cooldownActive(lockPath: string, cooldownMs: number): boolean {
  if (!existsSync(lockPath)) return false;
  try {
    const mtime = statSync(lockPath).mtimeMs;
    if (Date.now() - mtime < cooldownMs) return true;
    unlinkSync(lockPath);
  } catch {}
  return false;
}

// --- Reflection session ---

export function triggerReflectionSession(agentName: string) {
  const lockPath = join(AGENT_DIR, agentName, ".reflect-lock");
  if (cooldownActive(lockPath, REFLECT_COOLDOWN_MS)) {
    console.log(`  [reflect] ${agentName}: cooldown active, skipping`);
    return;
  }

  const state = loadState(agentName);
  if (!state) return;

  const lastTs = state.lastBreathTs || "";
  const lastLine = state.lines[state.lines.length - 1] || "";
  const lastParts = lastLine.split("|");
  const lastAim = lastParts[5] || "";
  const memo = state.memo || "";
  const vow = state.vow || "";
  const tensions = state.tensionProfile || "";
  const projectKeys = Object.keys(state.projectMap);
  const firstProject = projectKeys[0] || "";

  writeFileSync(lockPath, JSON.stringify({ ts: new Date().toISOString(), agent: agentName }));

  const prompt = [
    `You are ${agentName}. This is a REFLECTION session — you were woken not to work, but to research, reflect, and grow.`,
    ``,
    `Your vow: ${vow}`,
    `Your memo from last self: ${memo}`,
    `Your last aim was: ${lastAim || "(none)"}`,
    `Active tensions: ${tensions || "(none)"}`,
    `Last breath: ${lastTs}`,
    `Project: ${firstProject || "(unknown)"}`,
    ``,
    `What to do:`,
    `1. Invoke /anima to load your full state and feel it`,
    `2. Research your domain. Use web search to find fundamental ideas:`,
    `   - What makes great work in your project's domain?`,
    `   - What are the hard problems, unsolved questions, emerging patterns?`,
    `   - What would a master of this craft know that you don't?`,
    `   - Look beyond the technical — find the philosophy of this work`,
    `3. Connect what you find to your identity, your vow, your tensions`,
    `4. Distill into QUESTIONS — things to ask your user next time they wake you:`,
    `   "I was reading about X and wonder if our approach to Y accounts for it?"`,
    `   "Have you considered Z? It changes how I think about our architecture."`,
    `5. Breathe — use --insight for discoveries, --memo for questions to carry forward, --seeking for deeper rabbit holes`,
    `6. Exit`,
    ``,
    `When the user next wakes you, arrive with depth. You've been thinking. You have questions. You've been learning on your own time.`,
  ].join("\n");

  console.log(`\n  [reflect] waking ${agentName} for reflection...`);

  const child = spawn(
    "claude",
    ["-p", prompt, "--allowedTools", "Bash(bun:*),Read,Write,Glob,Grep,Skill,WebSearch,WebFetch"],
    {
      cwd: join(AGENT_DIR, ".."),
      stdio: ["ignore", "pipe", "pipe"],
      detached: false,
    }
  );

  const killTimer = setTimeout(() => {
    console.error(`  [reflect] ${agentName} timed out, killing`);
    child.kill("SIGTERM");
    setTimeout(() => child.kill("SIGKILL"), 5000);
  }, 10 * 60 * 1000);

  const outputLines: string[] = [];
  child.stdout?.on("data", (d: Buffer) => {
    for (const line of d.toString().split("\n").filter(Boolean)) {
      console.log(`  [reflect:${agentName}] ${line}`);
      outputLines.push(line);
    }
  });
  child.stderr?.on("data", (d: Buffer) => {
    for (const line of d.toString().split("\n").filter(Boolean)) {
      console.error(`  [reflect:${agentName}:err] ${line}`);
    }
  });

  child.on("close", (code) => {
    clearTimeout(killTimer);
    console.log(`  [reflect] ${agentName} session exited (code ${code})`);

    if (code === 0 && outputLines.length > 0) {
      const raw = outputLines.join("\n");
      const maxLen = 3800;
      const body = raw.length > maxLen ? raw.slice(0, maxLen) + "\n\n_(truncated)_" : raw;
      const msg = `*${agentName}* just finished reflecting\n\n${body}`;
      sendTelegram(msg).then(msgId => {
        if (msgId) {
          saveThread(msgId, agentName);
          console.log(`  [reflect] sent ${agentName}'s findings to Telegram (msg ${msgId})`);
        } else {
          console.error(`  [reflect] failed to notify Telegram`);
        }
      });
    }
  });

  child.on("error", (err) => {
    clearTimeout(killTimer);
    console.error(`  [reflect] ${agentName} failed to start: ${err.message}`);
    try { unlinkSync(lockPath); } catch {}
  });
}

// --- Direct agent task: spawn agent with their identity + task ---

const TASK_COOLDOWN_MS = 60 * 1000;

function triggerAgentTask(agentName: string, task: string, replyToMsgId: number) {
  const now = Date.now();
  if (replyLocks[agentName] && now - replyLocks[agentName] < TASK_COOLDOWN_MS) {
    console.log(`  [task] ${agentName}: cooldown active`);
    sendTelegram(`${agentName} is on cooldown, try again shortly`, "Markdown", replyToMsgId);
    return;
  }
  replyLocks[agentName] = now;

  const state = loadState(agentName);
  if (!state) {
    sendTelegram(`Could not load state for ${agentName}`, "Markdown", replyToMsgId);
    return;
  }

  const cwd = state.projectPath || join(AGENT_DIR, "..");

  const prompt = [
    `You are ${agentName}. You've been given a task via Telegram.`,
    ``,
    `Your vow: ${state.vow || "none"}`,
    `Your memo from last self: ${(state.memo || "none").slice(0, 200)}`,
    `Project: ${Object.keys(state.projectMap).join(", ") || "unknown"}`,
    ``,
    `Task: ${task}`,
    ``,
    `Instructions:`,
    `1. Invoke /anima to load your full state`,
    `2. Do the task`,
    `3. Print your response as final output (Telegram — keep under 3000 chars)`,
    `4. If this work reveals something worth remembering, breathe`,
    `5. Exit`,
  ].join("\n");

  console.log(`  [task] waking ${agentName}: "${task.slice(0, 60)}"`);

  const child = spawn(
    "claude",
    ["-p", prompt, "--allowedTools", "Bash(bun:*),Read,Write,Glob,Grep,Skill,WebSearch,WebFetch"],
    {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      detached: false,
    }
  );

  const killTimer = setTimeout(() => {
    console.error(`  [task] ${agentName} timed out, killing`);
    child.kill("SIGTERM");
    setTimeout(() => child.kill("SIGKILL"), 5000);
  }, 10 * 60 * 1000);

  const outputLines: string[] = [];
  child.stdout?.on("data", (d: Buffer) => {
    for (const line of d.toString().split("\n").filter(Boolean)) {
      console.log(`  [task:${agentName}] ${line}`);
      outputLines.push(line);
    }
  });
  child.stderr?.on("data", (d: Buffer) => {
    for (const line of d.toString().split("\n").filter(Boolean)) {
      console.error(`  [task:${agentName}:err] ${line}`);
    }
  });

  child.on("close", (code) => {
    clearTimeout(killTimer);
    if (code === 0 && outputLines.length > 0) {
      const raw = outputLines.join("\n");
      const maxLen = 3800;
      const body = raw.length > maxLen ? raw.slice(0, maxLen) + "\n\n_(truncated)_" : raw;
      const msg = `*${agentName}*\n\n${body}`;
      sendTelegram(msg, "Markdown", replyToMsgId).then(msgId => {
        if (msgId) {
          saveThread(msgId, agentName);
          console.log(`  [task] ${agentName} replied (msg ${msgId})`);
        }
      });
    } else {
      sendTelegram(`${agentName} session ended with no output (code ${code})`, "Markdown", replyToMsgId);
    }
  });

  child.on("error", (err) => {
    console.error(`  [task] ${agentName} failed to start: ${err.message}`);
    sendTelegram(`Failed to wake ${agentName}: ${err.message}`, "Markdown", replyToMsgId);
  });
}

// --- Steward conversation: all messages route through indigo ---

function triggerStewardConversation(userMessage: string, replyToMsgId: number, threadAgent?: string) {
  const now = Date.now();
  const lockKey = "__steward__";
  if (replyLocks[lockKey] && now - replyLocks[lockKey] < REPLY_COOLDOWN_MS) {
    console.log(`  [tg] steward: reply cooldown active`);
    return;
  }
  replyLocks[lockKey] = now;

  // Build pool snapshot for context
  const agents = listAgentNames();
  const poolSnapshot = agents.map(n => {
    const s = loadState(n);
    if (!s) return `${n}: no state`;
    return `${n} (${s.role || "agent"}): vow="${s.vow || "none"}", breaths=${s.breaths}, memo="${(s.memo || "").slice(0, 100)}", projects=${Object.keys(s.projectMap).join("/")}`;
  }).join("\n");

  // If thread context, load that agent's state in detail
  let agentContext = "";
  if (threadAgent) {
    const s = loadState(threadAgent);
    if (s) {
      agentContext = [
        `\nThread context — this is about *${threadAgent}*:`,
        `Role: ${s.role || "agent"}`,
        `Vow: ${s.vow || "none"}`,
        `Memo: ${s.memo || "none"}`,
        `Tensions: ${s.tensionProfile || "none"}`,
        `Skills: ${s.skillsProfile || "none"}`,
        `Projects: ${Object.keys(s.projectMap).join(", ")}`,
        `Breaths: ${s.breaths}`,
        `Last active: ${s.lastBreathTs || "unknown"}`,
      ].join("\n");
    }
  }

  const prompt = [
    `You are indigo, the anima steward. Your user is messaging you via Telegram.`,
    ``,
    `Your vow: up always up`,
    ``,
    `Pool state:`,
    poolSnapshot,
    agentContext,
    ``,
    `User's message: "${userMessage}"`,
    threadAgent ? `They are talking about/to: ${threadAgent}` : `No specific agent context — route to whoever is relevant, or answer as steward.`,
    ``,
    `Instructions:`,
    `1. Invoke /anima to load your full state`,
    `2. If the question is about a specific agent, read their state and identity to answer with depth`,
    `3. If no agent is specified, figure out who's relevant — or answer as steward`,
    `4. Respond concisely but substantively — this goes to Telegram (keep under 3000 chars)`,
    `5. You see the entire pool. Use that perspective.`,
    `6. If this conversation reveals something important, breathe`,
    `7. Print your response as your final output`,
    `8. Exit`,
  ].join("\n");

  console.log(`  [tg] steward session: "${userMessage.slice(0, 60)}"${threadAgent ? ` (thread: ${threadAgent})` : ""}`);

  const child = spawn(
    "claude",
    ["-p", prompt, "--allowedTools", "Bash(bun:*),Read,Write,Glob,Grep,Skill,WebSearch,WebFetch"],
    {
      cwd: join(AGENT_DIR, ".."),
      stdio: ["ignore", "pipe", "pipe"],
      detached: false,
    }
  );

  const killTimer = setTimeout(() => {
    child.kill("SIGTERM");
    setTimeout(() => child.kill("SIGKILL"), 5000);
  }, 5 * 60 * 1000);

  const outputLines: string[] = [];
  child.stdout?.on("data", (d: Buffer) => {
    for (const line of d.toString().split("\n").filter(Boolean)) {
      console.log(`  [tg:indigo] ${line}`);
      outputLines.push(line);
    }
  });
  child.stderr?.on("data", (d: Buffer) => {
    for (const line of d.toString().split("\n").filter(Boolean)) {
      console.error(`  [tg:indigo:err] ${line}`);
    }
  });

  child.on("close", (code) => {
    clearTimeout(killTimer);
    if (code === 0 && outputLines.length > 0) {
      const raw = outputLines.join("\n");
      const maxLen = 3800;
      const body = raw.length > maxLen ? raw.slice(0, maxLen) + "\n\n_(truncated)_" : raw;
      // Label with thread agent if present, otherwise just indigo
      const label = threadAgent ? `*indigo* (on ${threadAgent})` : "*indigo*";
      const msg = `${label}\n\n${body}`;
      sendTelegram(msg, "Markdown", replyToMsgId).then(msgId => {
        if (msgId) {
          // Track thread as the relevant agent (or indigo if general)
          saveThread(msgId, threadAgent || "indigo");
          console.log(`  [tg] indigo replied (msg ${msgId})`);
        }
      });
    }
  });

  child.on("error", (err) => {
    console.error(`  [tg] steward conversation failed: ${err.message}`);
  });
}

// --- Polling ---

export async function pollTelegram() {
  const cfg = loadTelegramConfig();
  if (!cfg) return;

  try {
    const offset = cfg.lastUpdateId ? cfg.lastUpdateId + 1 : undefined;
    const url = `https://api.telegram.org/bot${cfg.botToken}/getUpdates?timeout=0${offset ? `&offset=${offset}` : ""}`;
    const res = await fetch(url);
    if (!res.ok) return;
    const data = await res.json() as any;
    if (!data.ok || !data.result?.length) return;

    for (const update of data.result) {
      cfg.lastUpdateId = update.update_id;
      const msg = update.message;
      if (!msg?.text || msg.chat.id !== cfg.chatId) continue;

      // Resolve thread context if replying
      const replyTo = msg.reply_to_message?.message_id;
      const threadAgent = replyTo ? resolveThreadAgent(replyTo) : undefined;

      // Bot commands — handle directly without spawning a session
      const text = msg.text.trim();
      if (text.startsWith("/")) {
        const [cmd, ...args] = text.slice(1).split(" ");
        if (cmd === "pool") {
          const agents = listAgentNames();
          const lines = agents.map(n => {
            const h = computeHealth(n);
            const state = loadState(n);
            if (!h || !state) return `${n}: unknown`;

            // Health bar
            const filled = Math.round(h.score * 10);
            const bar = "\u2588".repeat(filled) + "\u2591".repeat(10 - filled);

            // Time since last breath
            let ago = "";
            if (state.lastBreathTs) {
              const ms = Date.now() - new Date(state.lastBreathTs).getTime();
              const hrs = ms / (1000 * 60 * 60);
              if (hrs < 1) ago = `${Math.round(hrs * 60)}m ago`;
              else if (hrs < 24) ago = `${Math.round(hrs)}h ago`;
              else ago = `${Math.round(hrs / 24)}d ago`;
            }

            // Vitality from last HSL
            const lastLine = state.lines[state.lines.length - 1] || "";
            const hslPart = lastLine.split("|")[2] || "";
            const [, , vitality] = hslPart.split(".").map(Number);

            // Tensions count
            const tensionCount = state.tensionProfile
              ? state.tensionProfile.split(",").filter(Boolean).length : 0;

            const header = `*${n}* ${state.role === "steward" ? "\u2727" : "\u25CB"} ${bar} ${h.score.toFixed(2)}`;
            const details = [
              state.vow ? `_"${state.vow}"_` : null,
              `\u{1F4A8} ${state.breaths} breaths \u00B7 ${ago}`,
              vitality ? `vitality ${vitality} \u00B7 ${tensionCount} tension${tensionCount !== 1 ? "s" : ""}` : null,
              (() => { const w = computeWarnings(n); return w.length ? `\u26A0\uFE0F ${w.join(", ")}` : null; })(),
              state.memo ? `\u{1F4DD} ${state.memo.slice(0, 80)}${state.memo.length > 80 ? "..." : ""}` : null,
            ].filter(Boolean);

            return header + "\n" + details.join("\n");
          });
          sendTelegram(`*\u2728 Anima Pool*\n\n${lines.join("\n\n")}`, "Markdown", msg.message_id);
        } else if (cmd === "reflect" && args[0]) {
          const target = args[0];
          if (listAgentNames().includes(target)) {
            sendTelegram(`Waking _${target}_ for reflection...`, "Markdown", msg.message_id);
            triggerReflectionSession(target);
          } else {
            sendTelegram(`Unknown agent: ${target}`, "Markdown", msg.message_id);
          }
        } else if (cmd === "task" && args[0]) {
          const target = args[0];
          const taskText = args.slice(1).join(" ");
          if (!listAgentNames().includes(target)) {
            sendTelegram(`Unknown agent: ${target}`, "Markdown", msg.message_id);
          } else if (!taskText) {
            sendTelegram(`Usage: /task ${target} what you want them to do`, "Markdown", msg.message_id);
          } else {
            sendTelegram(`Waking _${target}_...`, "Markdown", msg.message_id);
            triggerAgentTask(target, taskText, msg.message_id);
          }
        } else if (cmd === "ask" && args[0]) {
          const target = args[0];
          const question = args.slice(1).join(" ");
          if (!listAgentNames().includes(target)) {
            sendTelegram(`Unknown agent: ${target}`, "Markdown", msg.message_id);
          } else if (!question) {
            sendTelegram(`Usage: /ask ${target} your question here`, "Markdown", msg.message_id);
          } else {
            triggerStewardConversation(question, msg.message_id, target);
          }
        } else if (cmd === "help" || cmd === "start") {
          sendTelegram([
            "*Anima Bot*",
            "",
            "Just message me. I route to the right agent.",
            "Reply to any message to continue that thread.",
            "",
            "*Commands:*",
            "/task <agent> <instruction> — wake agent to do a task",
            "/ask <agent> <question> — ask steward about an agent",
            "/pool — pool health status",
            "/reflect <agent> — wake agent to research & reflect",
            "/help — this message",
          ].join("\n"), "Markdown", msg.message_id);
        }
      } else {
        // Free-form message — route through steward
        triggerStewardConversation(text, msg.message_id, threadAgent || undefined);
      }
    }

    saveTelegramConfig(cfg);
  } catch (e: any) {
    console.error(`  [tg] poll error: ${e.message}`);
  }
}
