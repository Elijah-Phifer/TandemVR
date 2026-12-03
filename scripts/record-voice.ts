/**
 * Records the demo voice guide (src/voice/lines.ts) to public/voice/<id>.mp3 with OpenAI text-to-speech,
 * and writes public/voice/manifest.json (id → hash of voice settings + text). The app only plays lines
 * listed in the manifest, and the hash busts browser caches when a line is re-recorded.
 *
 *   OPENAI_API_KEY=sk-... npx tsx scripts/record-voice.ts            # record new or changed lines only
 *   npx tsx scripts/record-voice.ts --dry-run                       # list what would be recorded (no key needed)
 *   OPENAI_API_KEY=sk-... npx tsx scripts/record-voice.ts --force    # re-record everything
 *   OPENAI_API_KEY=sk-... npx tsx scripts/record-voice.ts --only task.kitchen-pour,fault.COLLISION
 *
 * Optional env: TTS_MODEL (default gpt-4o-mini-tts), TTS_VOICE (default echo, a soft male voice; other male voices: ash, verse, onyx (deep)).
 * The key is read from the environment only; it is never written to disk or printed.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { VOICE_LINES, VOICE_PERSONA } from '../src/voice/lines';

const OUT = join(import.meta.dirname, '..', 'public', 'voice');
const MANIFEST = join(OUT, 'manifest.json');
const MODEL = process.env.TTS_MODEL ?? 'gpt-4o-mini-tts';
const VOICE = process.env.TTS_VOICE ?? 'echo';
const args = process.argv.slice(2);
const dry = args.includes('--dry-run');
const force = args.includes('--force');
const onlyArg = args[args.indexOf('--only') + 1];
const only = args.includes('--only') && onlyArg ? new Set(onlyArg.split(',').map((s) => s.trim())) : null;

const hash = (text: string) => createHash('sha1').update(JSON.stringify([MODEL, VOICE, VOICE_PERSONA, text])).digest('hex').slice(0, 10);

mkdirSync(OUT, { recursive: true });
const old: Record<string, string> = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, 'utf8')) : {};
const manifest: Record<string, string> = {};
const todo: { id: string; text: string; h: string }[] = [];
for (const [id, text] of Object.entries(VOICE_LINES)) {
  const h = hash(text);
  const have = old[id] === h && existsSync(join(OUT, `${id}.mp3`));
  if (have && !force && !(only && only.has(id))) { manifest[id] = h; continue; }
  if (only && !only.has(id)) { if (old[id] && existsSync(join(OUT, `${id}.mp3`))) manifest[id] = old[id]; continue; }
  todo.push({ id, text, h });
}

const chars = todo.reduce((n, t) => n + t.text.length, 0);
console.log(`${Object.keys(VOICE_LINES).length} lines, ${todo.length} to record (${chars} characters) with ${MODEL} / ${VOICE}.`);
if (dry) { for (const t of todo) console.log(`  ${t.id}`); process.exit(0); }

const key = process.env.OPENAI_API_KEY;
if (todo.length && !key) { console.error('Set OPENAI_API_KEY in your shell to record (or use --dry-run).'); process.exit(1); }

async function record(t: { id: string; text: string; h: string }) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: MODEL, voice: VOICE, input: t.text, instructions: VOICE_PERSONA, response_format: 'mp3' }),
    });
    if (res.ok) {
      writeFileSync(join(OUT, `${t.id}.mp3`), Buffer.from(await res.arrayBuffer()));
      manifest[t.id] = t.h;
      console.log(`  recorded ${t.id}`);
      return;
    }
    const msg = (await res.text()).slice(0, 300);
    if (attempt >= 3 || (res.status < 500 && res.status !== 429)) throw new Error(`${t.id}: HTTP ${res.status} ${msg}`);
    await new Promise((r) => setTimeout(r, 1500 * attempt));
  }
}

const queue = [...todo];
const failures: string[] = [];
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let t = queue.shift(); t; t = queue.shift()) {
    try { await record(t); } catch (e) { failures.push((e as Error).message); }
  }
}));

// drop recordings of lines that no longer exist
for (const f of readdirSync(OUT)) {
  if (f.endsWith('.mp3') && !(f.slice(0, -4) in VOICE_LINES)) { unlinkSync(join(OUT, f)); console.log(`  removed stale ${f}`); }
}
writeFileSync(MANIFEST, JSON.stringify(Object.fromEntries(Object.entries(manifest).sort()), null, 1) + '\n');
console.log(`Wrote ${Object.keys(manifest).length} lines to public/voice/manifest.json.`);
if (failures.length) { console.error(`${failures.length} failed:\n  ${failures.join('\n  ')}`); process.exit(1); }
