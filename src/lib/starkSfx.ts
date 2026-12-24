// Ultra-subtle synthesized Web Audio HUD cues (zero external files, zero latency)
let sfxCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  try {
    if (typeof window === 'undefined') return null;
    if (!sfxCtx || sfxCtx.state === 'closed') {
      sfxCtx = new AudioContext();
    }
    if (sfxCtx.state === 'suspended') {
      sfxCtx.resume().catch(() => {});
    }
    return sfxCtx;
  } catch {
    return null;
  }
}

function playTone(
  ctx: AudioContext,
  freqStart: number,
  freqEnd: number,
  duration: number,
  delay: number,
  gainPeak: number,
  type: OscillatorType = 'sine'
) {
  const now = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freqStart, now);
  osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(gainPeak, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

export function playActivateChime(muted: boolean, volume = 0.9): void {
  if (muted) return;
  const ctx = getCtx();
  if (!ctx) return;
  const g = Math.max(0.01, Math.min(0.09, volume * 0.065));
  playTone(ctx, 520, 780, 0.14, 0, g, 'sine');
  playTone(ctx, 780, 1040, 0.18, 0.07, g * 0.75, 'triangle');
}

export function playCompleteChime(muted: boolean, volume = 0.9): void {
  if (muted) return;
  const ctx = getCtx();
  if (!ctx) return;
  const g = Math.max(0.01, Math.min(0.08, volume * 0.055));
  playTone(ctx, 660, 660, 0.12, 0, g, 'sine');
  playTone(ctx, 880, 990, 0.22, 0.08, g * 0.8, 'sine');
}

export function playStopChime(muted: boolean, volume = 0.9): void {
  if (muted) return;
  const ctx = getCtx();
  if (!ctx) return;
  const g = Math.max(0.01, Math.min(0.07, volume * 0.05));
  playTone(ctx, 540, 320, 0.16, 0, g, 'sine');
}

export function playAlertChime(muted: boolean, volume = 0.9): void {
  if (muted) return;
  const ctx = getCtx();
  if (!ctx) return;
  const g = Math.max(0.01, Math.min(0.08, volume * 0.06));
  playTone(ctx, 620, 620, 0.09, 0, g, 'triangle');
  playTone(ctx, 760, 760, 0.12, 0.11, g * 0.9, 'triangle');
}
