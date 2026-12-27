// Pi + OMP extension. See SKILL.md for install.
// /tts (toggle) | /tts stop | /tts voice <voice_id>

// @ts-ignore - Node built-ins are provided by the Pi runtime.
import { spawn, type ChildProcess } from "node:child_process";
// @ts-ignore - Node built-ins are provided by the Pi runtime.
import {
  mkdirSync,
  readFileSync,
  existsSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
// @ts-ignore - Node built-ins are provided by the Pi runtime.
import { homedir, tmpdir } from "node:os";
// @ts-ignore - Node built-ins are provided by the Pi runtime.
import { join } from "node:path";

declare const process: {
  env: Record<string, string | undefined>;
  pid: number;
  kill(pid: number, signal?: string | number): boolean;
};

function envWithFallback(name: string): string | undefined {
  if (process.env[name]) return process.env[name];
  const f = join(homedir(), ".pi", "agent", ".env");
  if (!existsSync(f)) return undefined;
  const m = readFileSync(f, "utf8").match(
    new RegExp(`^${name}\\s*=\\s*(.+)$`, "m"),
  );
  return m?.[1]?.trim();
}

const API_KEY = envWithFallback("ELEVENLABS_API_KEY");
const VOICE_ID = envWithFallback("ELEVENLABS_VOICE_ID");
let voiceId = VOICE_ID;

const CONFIG = {
  apiBase:
    envWithFallback("ELEVENLABS_API_BASE") ?? "https://api.elevenlabs.io",
  modelId: envWithFallback("ELEVENLABS_MODEL_ID") ?? "eleven_flash_v2_5",
  outputFormat: envWithFallback("ELEVENLABS_OUTPUT_FORMAT") ?? "mp3_44100_128",
  stability: Number(envWithFallback("ELEVENLABS_STABILITY") ?? 0.4),
  similarityBoost: Number(
    envWithFallback("ELEVENLABS_SIMILARITY_BOOST") ?? 0.75,
  ),
  style: Number(envWithFallback("ELEVENLABS_STYLE") ?? 0),
  version: envWithFallback("ELEVENLABS_VERSION") ?? "v1",
  mode: envWithFallback("ELEVENLABS_MODE") ?? "text-to-speech",
  useSpeakerBoost:
    (envWithFallback("ELEVENLABS_USE_SPEAKER_BOOST") ?? "true") !== "false",
};

const MIN_CHUNK = 150; // chars per chunk after the first
const LOCK = join(tmpdir(), "elevenlabs-tts.lock");
const HEARTBEAT_MS = 500;
const STALE_MS = 3000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function cleanForSpeech(raw: string): string {
  return raw
    .split("\n")
    .filter((l) => !/[─-╿]|^\s*\|.*\|\s*$|^\s*\+[-=+]+\+?\s*$|-{3,}/.test(l)) // diagrams, tables, rules
    .join("\n")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1") // links: keep label
    .replace(/https?:\/\/\S+?(?=[.,!?]?(\s|$))/g, "link")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/(?<![A-Za-z0-9])_|_(?![A-Za-z0-9])|[#*~>\[\]`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function speedFor(text: string): number {
  if (/^(warning|careful|caution|danger)\b/i.test(text)) return 0.92;
  if (/\?$/.test(text)) return 0.97;
  if (/^\(.*\)\.?$/.test(text)) return 1.08;
  return 1.0;
}

// One speaker at a time across sessions
function writeHeartbeat() {
  try {
    writeFileSync(join(LOCK, "pid"), String(process.pid));
  } catch {}
}

let heartbeat: ReturnType<typeof setInterval> | undefined;

async function lock(signal: AbortSignal) {
  while (!signal.aborted) {
    try {
      mkdirSync(LOCK);
      writeHeartbeat();
      heartbeat = setInterval(writeHeartbeat, HEARTBEAT_MS);
      return;
    } catch {
      try {
        const pid = Number(readFileSync(join(LOCK, "pid"), "utf8"));
        if (pid === process.pid) return;
        const age = Date.now() - statSync(LOCK).mtimeMs;
        let alive = true;
        try {
          process.kill(pid, 0);
        } catch {
          alive = false;
        }
        if (!alive || age > STALE_MS)
          rmSync(LOCK, { recursive: true, force: true });
      } catch {}
      await sleep(100);
    }
  }
}

function unlock() {
  if (heartbeat) clearInterval(heartbeat);
  heartbeat = undefined;
  try {
    if (Number(readFileSync(join(LOCK, "pid"), "utf8")) === process.pid)
      rmSync(LOCK, { recursive: true, force: true });
  } catch {}
}

// Abbreviation guard: "e.g." "Dr." etc. are not sentence ends
const ABBREV = /\b(e\.g|i\.e|etc|vs|Dr|Mr|Mrs|Ms|St|No|Inc|Ltd|approx)\.$/i;

function isSentenceEnd(buf: string, idx: number): boolean {
  const before = buf.slice(0, idx);
  return !ABBREV.test(before);
}

export default function (pi: any) {
  let enabled = true;
  let muted = false; // set by barge-in
  let buffer = "";
  let first = true;
  let previous = "";
  let pending = 0;
  let queue: Promise<void> = Promise.resolve();
  let abort = new AbortController();
  let player: ChildProcess | undefined;
  let unsubscribe: (() => void) | undefined;
  let notify: ((msg: string, level: "info" | "error") => void) | undefined;

  function stop() {
    abort.abort();
    abort = new AbortController();
    player?.kill("SIGKILL");
    player = undefined;
    buffer = "";
    pending = 0;
    queue = Promise.resolve();
    unlock();
  }

  async function speak(text: string, before: string, signal: AbortSignal) {
    await lock(signal);
    if (signal.aborted) return;
    const res = await fetch(
      `${CONFIG.apiBase}/${CONFIG.version}/${CONFIG.mode}/${voiceId}/stream?output_format=${CONFIG.outputFormat}`,
      {
        method: "POST",
        signal,
        headers: { "xi-api-key": API_KEY!, "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          model_id: CONFIG.modelId,
          previous_text: before || undefined, // keeps intonation across chunks
          voice_settings: {
            speed: speedFor(text),
            stability: CONFIG.stability,
            similarity_boost: CONFIG.similarityBoost,
            style: CONFIG.style,
            use_speaker_boost: CONFIG.useSpeakerBoost,
          },
        }),
      },
    );
    if (!res.ok || !res.body) throw new Error(`ElevenLabs HTTP ${res.status}`);
    if (signal.aborted) return;

    const p = spawn("ffplay", [
      "-nodisp",
      "-autoexit",
      "-loglevel",
      "quiet",
      // Lead-in silence so device wake-up does not eat the first words
      "-af",
      "aresample=48000,adelay=250:all=1,alimiter=limit=0.95",
      "-i",
      "pipe:0",
    ]);

    player = p;
    const finished = new Promise<void>((resolve, reject) => {
      p.on("error", reject);
      p.on("close", () => resolve());
    });
    finished.catch(() => {});
    p.stdin!.on("error", () => {});
    try {
      const reader = res.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        p.stdin!.write(value);
      }
      p.stdin!.end();
    } catch (e) {
      p.kill("SIGKILL");
      throw e;
    } finally {
      if (player === p) player = undefined;
    }
    await finished;
  }

  function enqueue(raw: string) {
    const text = cleanForSpeech(raw);
    if (!API_KEY || !/[\p{L}\p{N}]/u.test(text)) return;
    const { signal } = abort;
    const before = previous;
    previous = text;
    first = false;
    pending++;
    queue = queue
      .then(() => (signal.aborted ? undefined : speak(text, before, signal)))
      .catch((e) => {
        if (!signal.aborted) {
          previous = "";
          const msg = `ElevenLabs TTS failed: ${e instanceof Error ? e.message : String(e)}`;
          if (notify) notify(msg, "error");
          else console.error(msg);
        }
      })
      .finally(() => {
        if (!signal.aborted && --pending === 0) unlock();
      });
  }

  function feed(delta: string) {
    buffer = (buffer + delta)
      .replace(/<think>[\s\S]*?<\/think>/g, "")
      .replace(/```[\s\S]*?```/g, " Code block omitted. ");
    // Hold back anything inside an unclosed block
    const open = buffer.search(/<think>|```/);
    const ready = open < 0 ? buffer : buffer.slice(0, open);
    const ends = [...ready.matchAll(/[.!?]+["')\]]*(?=\s)|\n\n/g)]
      .map((m) => m.index! + m[0].length)
      .filter((e) => isSentenceEnd(ready, e));
    const cut = first ? ends[0] : ends.find((e) => e >= MIN_CHUNK);
    if (!cut) return;
    enqueue(buffer.slice(0, cut));
    buffer = buffer.slice(cut);
    feed("");
  }

  function flush() {
    const rest = buffer.split(/<think>|```/)[0];
    buffer = "";
    if (enabled && !muted) enqueue(rest);
  }

  function bargeIn() {
    if (!pending && !buffer) return;
    muted = true;
    stop();
  }

  pi.registerCommand("tts", {
    description: "ElevenLabs voice: toggle | stop | voice <id>",
    handler: async (args: string, ctx: any) => {
      const [cmd, id] = (args || "").trim().split(/\s+/);
      if (cmd === "stop") return bargeIn();
      if (cmd === "voice") {
        if (!id || !/^\w+$/.test(id)) {
          return ctx.ui.notify(
            "Voice ID required. Format: /tts voice <id> (letters, digits, underscore).",
            "error",
          );
        }
        voiceId = id;
        return ctx.ui.notify(`Voice: ${id}`, "info");
      }
      enabled = !enabled;
      if (!enabled) stop();
      ctx.ui.notify(`ElevenLabs TTS: ${enabled ? "ON" : "OFF"}`, "info");
    },
  });

  pi.on("session_start", async (_e: any, ctx: any) => {
    notify = ctx.hasUI ? ctx.ui.notify.bind(ctx.ui) : undefined;

    // Startup validation: fail before the first reply, not on it
    if (!API_KEY) {
      notify?.(
        "ElevenLabs: ELEVENLABS_API_KEY not set. TTS disabled.",
        "error",
      );
      enabled = false;
    }
    if (!voiceId) {
      notify?.("ElevenLabs: no voice ID set. Use /tts voice <id>.", "error");
    }

    unsubscribe?.();
    unsubscribe = ctx.ui.onTerminalInput?.((data: string) => {
      // Ignore arrows, focus reports etc.; a bare Esc still counts
      if (data === "\x1b" || !data.startsWith("\x1b")) bargeIn();
      return undefined;
    });
  });
  pi.on("input", async () => bargeIn());
  pi.on("agent_start", async () => {
    muted = false;
  });
  pi.on("message_start", async () => {
    buffer = "";
    first = true;
    previous = "";
  });
  pi.on("message_update", async (event: any) => {
    const d = event.assistantMessageEvent;
    if (enabled && !muted && d?.type === "text_delta" && d.delta) feed(d.delta);
  });
  pi.on("message_end", async (event: any) => {
    if (event.message?.role === "assistant") flush();
  });
  pi.on("session_shutdown", async () => {
    unsubscribe?.();
    stop();
  });
}
