let ctx: AudioContext | null = null
export const audio = { on: true }

/** Browsers only allow sound after a gesture, so this is called from the first key or tap. */
export function unlockAudio() {
  if (!audio.on) return
  try {
    ctx ??= new AudioContext()
    void ctx.resume()
  } catch {
    ctx = null
  }
}

function tone(from: number, to: number, at: number, len: number, type: OscillatorType, gain: number) {
  if (!ctx || !audio.on) return
  const t = ctx.currentTime + at
  const o = ctx.createOscillator()
  const g = ctx.createGain()
  o.type = type
  o.frequency.setValueAtTime(from, t)
  o.frequency.exponentialRampToValueAtTime(to, t + len)
  g.gain.setValueAtTime(gain, t)
  g.gain.exponentialRampToValueAtTime(0.0001, t + len)
  o.connect(g).connect(ctx.destination)
  o.start(t)
  o.stop(t + len)
}

export const sounds = {
  /** An indicator tick, higher on the right. */
  turn: (dir: number) => tone(dir > 0 ? 880 : 660, dir > 0 ? 820 : 620, 0, 0.06, 'square', 0.03),
  eat: () => {
    tone(420, 640, 0, 0.09, 'triangle', 0.16)
    tone(640, 980, 0.08, 0.13, 'triangle', 0.16)
  },
  win: () => {
    ;[523, 659, 784, 1047].forEach((f, i) => tone(f, f, i * 0.13, i === 3 ? 0.7 : 0.2, 'triangle', 0.18))
  },
  die: () => {
    tone(320, 70, 0, 0.5, 'sawtooth', 0.1)
    tone(180, 45, 0.12, 0.6, 'triangle', 0.16)
  },
}
