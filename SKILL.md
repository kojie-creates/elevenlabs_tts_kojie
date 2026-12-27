---
name: elevenlabs-tts
description: Speak assistant replies aloud with ElevenLabs text-to-speech. Streams audio while the reply is generated. Use when the user wants voice output, read-aloud, or ElevenLabs TTS in Pi or OMP.
---

# ElevenLabs TTS

Adds a Pi/OMP extension that reads assistant replies aloud using ElevenLabs. This is Kojie's voice in particular (6d7aC7it7gEDGZJmTrhq). David(sounds like a young Jude Law): 5gLuKtB16QIQv1vuSas1, Eddie Sterling: VsQmyFHffusQDewmHB5v

## Setup

1. Put `elevenlabs-tts.ts` where your Pi/OMP extensions load from.
2. Create `~/.pi/agent/.env`:

   ```
   ELEVENLABS_API_KEY=your_key_here
   ELEVENLABS_VOICE_ID=6d7aC7it7gEDGZJmTrhq
   ```

3. Install `ffplay` (FFmpeg) and make sure it is on PATH.
4. Restart the agent.

Real environment variables override the `.env` file.

## Usage

- `/tts`: toggle on or off
- `/tts stop`: stop now
- `/tts voice <id>`: change voice for this session

Speech stops when the user types a new message or presses Esc.

## Behavior

- First sentence speaks immediately. Later text is sent in chunks of about 150 characters.
- Code blocks are replaced with "Code block omitted."
- Tables, diagram lines, and rules are dropped. Links are read as their label or "link".
- `<think>` blocks are never spoken.

## Security

- Never write API keys into this skill or any file that gets committed.
- Do not log or print the key.
