/** One-time setup: sound effects + whisper.cpp + speech model (~1.5 GB for medium.en). */
import { loadConfig } from "./lib/config";
import { ensureWhisper } from "./lib/transcribe";
import { ensureSfx } from "./make-sfx";

const cfg = loadConfig();
ensureSfx();
console.log("✓ Sound effects in public/sfx");
await ensureWhisper(cfg);
console.log(`✓ whisper.cpp ${cfg.transcription.whisperCppVersion} + ${cfg.transcription.model} model in .whisper/`);
