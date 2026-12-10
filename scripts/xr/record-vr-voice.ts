/**
 * TandemVR: records the VR tour's voice lines (src/xr/tour/lines.ts) to public/voice/vr/vrtour.<id>.mp3 and writes
 * public/voice/vr/manifest.json, with the same voice, model and persona as upstream's demo voice guide
 * (scripts/record-voice.ts), so the VR tour sounds like the desktop one. Without recordings the VR tour speaks each
 * line through the speech endpoint instead.
 *
 *   OPENAI_API_KEY=sk-... npm run voice:record:vr            # record new or changed lines only
 *   npm run voice:record:vr -- --dry-run                     # list what would be recorded (no key needed)
 *   OPENAI_API_KEY=sk-... npm run voice:record:vr -- --force # re-record everything
 *
 * The key is read from the environment only; it is never written to disk or printed.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { VOICE_PERSONA } from '../../src/voice/lines';
import { VR_TOUR_LINES } from '../../src/xr/tour/lines';

const OUT = join(import.meta.dirname, '..', '..', 'public', 'voice', 'vr');
const MANIFEST = join(OUT, 'manifest.json');
const MODEL = process.env.TTS_MODEL ?? 'gpt-4o-mini-tts';
const VOICE = process.env.TTS_VOICE ?? 'echo';
const dry = process.argv.includes('--dry-run');
const force = process.argv.includes('--force');
const lines = Object.fromEntries(Object.entries(VR_TOUR_LINES).map(([id, text]) => [`vrtour.${id}`, text]));
const hash = (text: string) => createHash('sha1').update(JSON.stringify([MODEL, VOICE, VOICE_PERSONA, text])).digest('hex').slice(0, 10);

mkdirSync(OUT, { recursive: true });
const old: Record<string, string> = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, 'utf8')) : {};
const manifest: Record<string, string> = {};
const todo = Object.entries(lines).filter(([id, text]) => {
  const h = hash(text);
  if (!force && old[id] === h && existsSync(join(OUT, `${id}.mp3`))) { manifest[id] = h; return false; }
  return true;
});
console.log(`${Object.keys(lines).length} VR tour lines, ${todo.length} to record with ${MODEL} / ${VOICE}.`);
if (dry) { for (const [id] of todo) console.log(`  ${id}`); process.exit(0); }
const key = process.env.OPENAI_API_KEY;
if (todo.length && !key) { console.error('Set OPENAI_API_KEY in your shell to record (or use --dry-run).'); process.exit(1); }

const failures: string[] = [];
for (const [id, text] of todo) {
  const res = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, voice: VOICE, input: text, instructions: VOICE_PERSONA, response_format: 'mp3' }),
  });
  if (!res.ok) { failures.push(`${id}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`); continue; }
  writeFileSync(join(OUT, `${id}.mp3`), Buffer.from(await res.arrayBuffer()));
  manifest[id] = hash(text);
  console.log(`  recorded ${id}`);
}
for (const f of readdirSync(OUT)) if (f.endsWith('.mp3') && !(f.slice(0, -4) in lines)) { unlinkSync(join(OUT, f)); console.log(`  removed stale ${f}`); }
writeFileSync(MANIFEST, JSON.stringify(Object.fromEntries(Object.entries(manifest).sort()), null, 1) + '\n');
console.log(`Wrote ${Object.keys(manifest).length} lines to public/voice/vr/manifest.json.`);
if (failures.length) { console.error(`${failures.length} failed:\n  ${failures.join('\n  ')}`); process.exit(1); }
