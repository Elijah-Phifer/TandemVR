/**
 * The VR tour's voice guide: reads each step aloud (lines in `./lines.ts`). Like upstream's voice guide it speaks
 * only in the demo and follows the sound settings' voice toggle; the AI partner's own speech always wins.
 * A pre-recorded `public/voice/vr/vrtour.<id>.mp3` (listed in its manifest) is used when present; otherwise the
 * line is synthesized once through the speech endpoint and cached for the session.
 */
import { useApp } from '../../store';
import { sound } from '../../audio/sound';
import { agentSpeaking } from '../hooks';
import { vrPrefs } from '../prefs';
import { audioCtx, synth, voiceAvailable } from '../voice';
import { VR_TOUR_LINES } from './lines';

let manifest: Promise<Record<string, string>> | null = null;
const loadManifest = () => (manifest ??= fetch(`${import.meta.env.BASE_URL}voice/vr/manifest.json`, { cache: 'no-cache' })
  .then((r) => (r.ok ? r.json() : {})).catch(() => ({})) as Promise<Record<string, string>>);

export class TourVoice {
  private cache = new Map<string, Promise<AudioBuffer | null>>();
  private src: AudioBufferSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private buf = new Uint8Array(256);
  private want = '';
  level = 0;
  private ducked = false;
  private duck(on: boolean) { if (on !== this.ducked) { this.ducked = on; sound.duck(on); } }

  enabled() {
    const s = useApp.getState();
    return s.mode === 'demo' && sound.prefs.voice && !vrPrefs.muted;
  }
  get talking() { return !!this.src; }

  private load(id: string): Promise<AudioBuffer | null> {
    let p = this.cache.get(id);
    if (!p) {
      p = loadManifest().then(async (m) => {
        const key = `vrtour.${id}`;
        if (m[key]) {
          const r = await fetch(`${import.meta.env.BASE_URL}voice/vr/${key}.mp3?v=${m[key]}`);
          if (r.ok) return audioCtx().decodeAudioData(await r.arrayBuffer());
        }
        const text = VR_TOUR_LINES[id];
        return text && voiceAvailable() ? synth(text) : null;
      }).catch(() => null);
      this.cache.set(id, p);
    }
    return p;
  }
  /** Fetch a step's line ahead of time (the next step), so it starts without a gap. */
  prefetch(id: string) { if (this.enabled() && VR_TOUR_LINES[id]) void this.load(id); }

  /** Speak a step's line (replacing whatever the guide was saying). */
  async say(id: string) {
    this.stop();
    if (!this.enabled() || !VR_TOUR_LINES[id]) return;
    this.want = id;
    const b = await this.load(id);
    if (!b || this.want !== id || !this.enabled() || agentSpeaking()) return;
    const ac = audioCtx();
    if (!this.analyser) { this.analyser = ac.createAnalyser(); this.analyser.fftSize = 256; this.analyser.connect(ac.destination); }
    const src = ac.createBufferSource();
    src.buffer = b;
    src.connect(this.analyser);
    src.onended = () => { if (this.src === src) this.src = null; };
    this.src = src;
    this.duck(true);
    src.start();
  }
  /** Mouth level 0..1 for the avatar while the guide speaks. */
  sample(): number {
    if (!this.src || !this.analyser) { this.level *= 0.8; if (this.level < 0.01) this.duck(false); return this.level; }
    if (agentSpeaking()) { this.stop(); return 0; } // the partner's answer wins
    this.analyser.getByteTimeDomainData(this.buf);
    let sum = 0;
    for (const v of this.buf) { const x = (v - 128) / 128; sum += x * x; }
    this.level += (Math.min(1, Math.sqrt(sum / this.buf.length) * 4) - this.level) * 0.5;
    return this.level;
  }
  stop() {
    this.want = '';
    try { this.src?.stop(); } catch { /* already stopped */ }
    this.src = null;
    this.duck(false);
  }
}
