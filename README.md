# ElevenLabs TTS for Pi / OMP

Speaks your assistant's replies aloud with ElevenLabs text-to-speech using Kojie's voice. Streams audio as the model writes, so speech starts before the reply finishes.

## Requirements

- Pi or OMP agent runtime
- `ffplay` (part of FFmpeg) on your PATH
- An ElevenLabs API key and a voice ID

## Install

1. Copy `elevenlabs-tts.ts` into your Pi/OMP extensions folder.
2. Create `~/.pi/agent/.env` from `.env.example`:

   ```
   ELEVENLABS_API_KEY=your_key_here
   ELEVENLABS_VOICE_ID=6d7aC7it7gEDGZJmTrhq
   ELEVENLABS_API_BASE=https://api.elevenlabs.io
   ELEVENLABS_MODEL_ID=eleven_flash_v2_5
   ELEVENLABS_OUTPUT_FORMAT=mp3_44100_128
   ELEVENLABS_STABILITY=0.4
   ELEVENLABS_SIMILARITY_BOOST=0.75
   ELEVENLABS_STYLE=0
   ELEVENLABS_USE_SPEAKER_BOOST=true
   ```

```
Usage:

| Parameter        | Default | Range     | What It Controls                                                                                                          | Trade-offs                                                                                                                                                                                                                                                                |
| ---------------- | ------- | --------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| stability        | 0.5     | 0.0 – 1.0 | Emotional variation vs. consistency. Controls how much the tone and pacing vary between sentences and generations.        | Lower values (0.3–0.45): more expressive, dynamic, and emotional, but can sound erratic or go off-key. Higher values (0.65–0.85): steady, predictable pacing, but can sound monotonous.                                                                                   |
| similarity_boost | 0.75    | 0.0 – 1.0 | Timbre and voice fidelity. Dictates how strictly the model replicates the acoustic characteristics of the target voice.   | Lower values (~0.5): captures a general vocal archetype with smoother, more flexible delivery. Higher values (0.75–0.9): locks tightly onto the original speaker's identity and sharpens consonants, though pushing near 1.0 can introduce audio artifacts or distortion. |
| style            | 0.0     | 0.0 – 1.0 | Style exaggeration. Amplifies the distinct speaking mannerisms, cadence, and dramatic flair of the original voice sample. | Any value above 0.0 increases computational load (adding slight latency) and reduces overall stability. ElevenLabs recommends keeping it at 0.0 for general use.                                                                                                          |
```

3. Restart the agent.

Keys can also come from real environment variables. Those take priority over the `.env` file.

## Commands

| Command           | Effect                                      |
| ----------------- | ------------------------------------------- |
| `/tts`            | Toggle speech on or off                     |
| `/tts stop`       | Stop speaking now                           |
| `/tts voice <id>` | Switch to another voice ID for this session |

Speaking stops when you type or press Esc.

## Notes

- Code blocks, tables, diagrams, and links are skipped or shortened before speech.
- Never commit your `.env` file. The included `.gitignore` blocks it.
- Voice IDs are not secret on their own, but treat yours as private anyway.

## License

MIT. See `LICENSE`.
