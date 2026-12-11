// A short two-tone chime made in the browser (no sound file to download).
let context: AudioContext | null = null;

export function chime(times = 1) {
  try {
    context = context ?? new AudioContext();
    const start = context.currentTime;
    for (let n = 0; n < times; n++) {
      [880, 660].forEach((freq, i) => {
        const osc = context!.createOscillator();
        const gain = context!.createGain();
        const t0 = start + n * 1.1 + i * 0.35;
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.exponentialRampToValueAtTime(0.4, t0 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.6);
        osc.connect(gain).connect(context!.destination);
        osc.start(t0);
        osc.stop(t0 + 0.65);
      });
    }
  } catch { /* sound not available: the visual alert still shows */ }
}

/** Browsers only allow sound after a click; call this from a click handler once. */
export function unlockSound() {
  try { context = context ?? new AudioContext(); void context.resume(); } catch { /* ignore */ }
}
