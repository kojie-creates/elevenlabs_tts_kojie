# ElevenLabs TTS for Pi / OMP

Speaks your assistant's replies aloud with ElevenLabs text-to-speech. Streams audio as the model writes, so speech starts before the reply finishes.

## Requirements

- Pi or OMP agent runtime
- `ffplay` (part of FFmpeg) on your PATH
- An ElevenLabs API key and a voice ID

## Install

1. Copy `elevenlabs-tts.ts` into your Pi/OMP extensions folder.
2. Create `~/.pi/agent/.env` from `.env.example`:

   ```
   ELEVENLABS_API_KEY=your_key_here
   ELEVENLABS_VOICE_ID=YOUR_VOICE_ID
   ```

3. Restart the agent.

Keys can also come from real environment variables. Those take priority over the `.env` file.

## Commands

| Command | Effect |
|---|---|
| `/tts` | Toggle speech on or off |
| `/tts stop` | Stop speaking now |
| `/tts voice <id>` | Switch to another voice ID for this session |

Speaking stops when you type or press Esc.

## Notes

- Code blocks, tables, diagrams, and links are skipped or shortened before speech.
- Never commit your `.env` file. The included `.gitignore` blocks it.
- Voice IDs are not secret on their own, but treat yours as private anyway.

## License

MIT. See `LICENSE`.
