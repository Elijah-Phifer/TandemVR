import type { WaitInfo } from '../sim/types';

const val = (v: boolean | string) => (typeof v === 'string' ? `"${v}"` : String(v));

/** Short status-bar text for a program waiting on an input. */
export function waitStatus(w: WaitInfo): string {
  if (w.stuck?.reason === 'out-of-parts') return 'Waiting: no parts left';
  if (w.stuck?.reason === 'conveyor-off') return 'Waiting: conveyor is off';
  return `Waiting for ${w.input}`;
}

/** One sentence for the Log and tooltips: what it waits for and, when it can never happen, what to do. */
export function waitHint(w: WaitInfo): string {
  const base = `Waiting for ${w.input} to be ${val(w.value)}`;
  if (w.stuck?.reason === 'out-of-parts') return `${base}, but the conveyor has already delivered all ${w.stuck.count} parts, so no more will come. Stop the program and check how many parts your loop picks.`;
  if (w.stuck?.reason === 'conveyor-off') return `${base}, but the conveyor is stopped (${w.stuck.output} is off), so no part will arrive. Set ${w.stuck.output} to true before waiting.`;
  return `${base}.`;
}
