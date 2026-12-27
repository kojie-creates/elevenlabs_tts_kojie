// Pi + OMP extension. See SKILL.md for install.
// /tts (toggle) | /tts stop | /tts voice <voice_id>

// @ts-ignore -- Node built-ins are provided by the Pi/OMP host runtime.
import { spawn, type ChildProcess } from "node:child_process";
// @ts-ignore -- Node built-ins are provided by the Pi/OMP host runtime.
import {
  mkdirSync,
  readFileSync,
  existsSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
// @ts-ignore -- Node built-ins are provided by the Pi/OMP host runtime.
import { homedir, tmpdir } from "node:os";
// @ts-ignore -- Node built-ins are provided by the Pi/OMP host runtime.
import { join } from "node:path";

declare const process: {
  pid: number;
  env: Record<string, string | undefined>;
  kill(pid: number, signal?: number | string): boolean;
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

const MIN_CHUNK = 150; // chars per chunk after the first
const LOCK = join(tmpdir(), "elevenlabs-tts.lock");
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
async function lock(signal: AbortSignal) {
  while (!signal.aborted) {
    try {
      mkdirSync(LOCK);
      writeFileSync(join(LOCK, "pid"), String(process.pid));
      return;
    } catch {
      try {
        const pid = Number(readFileSync(join(LOCK, "pid"), "utf8"));
        if (pid === process.pid) return;
        process.kill(pid, 0); // throws if owner is dead
      } catch {
        try {
          if (Date.now() - statSync(LOCK).mtimeMs > 2000)
            rmSync(LOCK, { recursive: true, force: true });
        } catch {}
      }
      await sleep(100);
    }
  }
}

function unlock() {
  try {
    if (Number(readFileSync(join(LOCK, "pid"), "utf8")) === process.pid)
      rmSync(LOCK, { recursive: true, force: true });
  } catch {}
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
      `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}/stream?output_format=mp3_44100_128`,
      {
        method: "POST",
        signal,
        headers: { "xi-api-key": API_KEY!, "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          model_id: "eleven_flash_v2_5",
          previous_text: before || undefined, // keeps intonation across chunks
          voice_settings: {
            speed: speedFor(text),
            stability: 0.4,
            similarity_boost: 0.75,
            style: 0,
            use_speaker_boost: true,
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
    const reader = res.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      p.stdin!.write(value);
    }
    p.stdin!.end();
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
        if (!signal.aborted) console.error(`TTS failed: ${e.message}`);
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
    const ends = [...ready.matchAll(/[.!?]+["')\]]*(?=\s)|\n\n/g)].map(
      (m) => m.index! + m[0].length,
    );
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
      if (cmd === "voice" && /^\w+$/.test(id || "")) {
        voiceId = id;
        return ctx.ui.notify(`Voice: ${id}`, "info");
      }
      enabled = !enabled;
      if (!enabled) stop();
      ctx.ui.notify(`ElevenLabs TTS: ${enabled ? "ON" : "OFF"}`, "info");
    },
  });

  pi.on("session_start", async (_e: any, ctx: any) => {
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
