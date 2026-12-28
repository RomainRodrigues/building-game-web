/**
 * Sons synthétisés avec Web Audio : aucun fichier à charger. Le contexte n'est
 * créé qu'au premier geste du joueur (`unlock`), comme l'exigent les navigateurs.
 */
import type { MaterialType } from '../build/materials'
import type { ItemId } from '../combat/items'
import { createRandom } from '../utils/random'

export interface Listener {
  readonly x: number
  readonly z: number
  readonly yaw: number
}
export interface Emitter {
  readonly x: number
  readonly z: number
}

type UiSound = 'hit' | 'headshot' | 'shieldBreak' | 'kill' | 'edit' | 'editConfirm' | 'tick' | 'go' | 'win' | 'lose' | 'empty' | 'hurt'

const NOISE_DURATION = 1
/** Distance (m) à laquelle un son a perdu la moitié de son volume. */
const HALF_DISTANCE = 16
const MAX_PAN = 0.8

interface Tone {
  freq: number
  /** Fréquence finale (glissement exponentiel). */
  to?: number
  duration: number
  gain: number
  type?: OscillatorType
  delay?: number
}
interface Noise {
  duration: number
  gain: number
  filter: BiquadFilterType
  freq: number
  to?: number
  delay?: number
}

const GUNSHOTS: Partial<Record<ItemId, { noise: Noise, tone: Tone }>> = {
  rifle: {
    noise: { duration: 0.16, gain: 0.5, filter: 'lowpass', freq: 3800, to: 500 },
    tone: { freq: 190, to: 55, duration: 0.11, gain: 0.5, type: 'triangle' },
  },
  shotgun: {
    noise: { duration: 0.4, gain: 0.95, filter: 'lowpass', freq: 2600, to: 180 },
    tone: { freq: 125, to: 32, duration: 0.28, gain: 0.95, type: 'triangle' },
  },
  smg: {
    noise: { duration: 0.09, gain: 0.36, filter: 'bandpass', freq: 2300, to: 900 },
    tone: { freq: 260, to: 90, duration: 0.07, gain: 0.32, type: 'square' },
  },
  sniper: {
    noise: { duration: 0.6, gain: 0.9, filter: 'lowpass', freq: 5200, to: 200 },
    tone: { freq: 210, to: 36, duration: 0.34, gain: 0.9, type: 'sawtooth' },
  },
}

const UI_TONES: Readonly<Record<UiSound, readonly Tone[]>> = {
  hit: [{ freq: 1150, to: 850, duration: 0.05, gain: 0.22, type: 'square' }],
  headshot: [
    { freq: 1900, duration: 0.07, gain: 0.26, type: 'triangle' },
    { freq: 2600, duration: 0.12, gain: 0.2, type: 'triangle', delay: 0.035 },
  ],
  shieldBreak: [
    { freq: 1500, to: 300, duration: 0.26, gain: 0.26, type: 'sawtooth' },
    { freq: 2300, to: 700, duration: 0.2, gain: 0.16, type: 'triangle', delay: 0.03 },
  ],
  kill: [
    { freq: 520, duration: 0.09, gain: 0.26, type: 'triangle' },
    { freq: 780, duration: 0.09, gain: 0.26, type: 'triangle', delay: 0.08 },
    { freq: 1040, duration: 0.24, gain: 0.26, type: 'triangle', delay: 0.16 },
  ],
  edit: [{ freq: 880, duration: 0.03, gain: 0.14, type: 'square' }],
  editConfirm: [
    { freq: 620, duration: 0.04, gain: 0.16, type: 'square' },
    { freq: 930, duration: 0.06, gain: 0.16, type: 'square', delay: 0.04 },
  ],
  tick: [{ freq: 520, duration: 0.09, gain: 0.26, type: 'triangle' }],
  go: [{ freq: 1040, duration: 0.32, gain: 0.3, type: 'triangle' }],
  win: [523, 659, 784, 1047].map((freq, i) => ({ freq, duration: 0.3, gain: 0.24, type: 'triangle', delay: i * 0.12 })),
  lose: [440, 370, 311].map((freq, i) => ({ freq, duration: 0.34, gain: 0.22, type: 'triangle', delay: i * 0.17 })),
  empty: [{ freq: 300, duration: 0.03, gain: 0.16, type: 'square' }],
  hurt: [{ freq: 170, to: 80, duration: 0.13, gain: 0.4, type: 'sawtooth' }],
}

const MATERIAL_TONES: Readonly<Record<MaterialType, { freq: number, type: OscillatorType, noise: number }>> = {
  wood: { freq: 210, type: 'triangle', noise: 1300 },
  stone: { freq: 140, type: 'triangle', noise: 750 },
  metal: { freq: 430, type: 'square', noise: 3000 },
}

export class Sound {
  private context: AudioContext | null = null
  private master: GainNode | null = null
  private noiseBuffer: AudioBuffer | null = null
  private listener: Listener = { x: 0, z: 0, yaw: 0 }
  private readonly rng = createRandom(3)

  constructor(private volume: number) {}

  unlock() {
    if (this.context) {
      void this.context.resume()
      return
    }
    const context = new AudioContext()
    const compressor = context.createDynamicsCompressor()
    this.master = context.createGain()
    this.master.gain.value = this.volume
    this.master.connect(compressor).connect(context.destination)
    this.noiseBuffer = context.createBuffer(1, context.sampleRate * NOISE_DURATION, context.sampleRate)
    const samples = this.noiseBuffer.getChannelData(0)
    for (let i = 0; i < samples.length; i++) samples[i] = this.rng.range(-1, 1)
    this.context = context
  }

  setVolume(volume: number) {
    this.volume = volume
    if (this.master) this.master.gain.value = volume
  }

  setListener(listener: Listener) {
    this.listener = listener
  }

  dispose() {
    void this.context?.close()
    this.context = this.master = null
  }

  ui(sound: UiSound) {
    for (const tone of UI_TONES[sound]) this.tone(tone, this.master)
  }

  gunshot(item: ItemId, at: Emitter) {
    const shot = GUNSHOTS[item]
    if (!shot) return
    const out = this.at(at)
    this.noise(shot.noise, out)
    this.tone(shot.tone, out)
  }

  swing(at: Emitter) {
    this.noise({ duration: 0.16, gain: 0.2, filter: 'bandpass', freq: 500, to: 1500 }, this.at(at))
  }

  /** Coup reçu par une construction ou un décor. */
  impact(material: MaterialType, at: Emitter, strength = 1) {
    const { freq, type, noise } = MATERIAL_TONES[material]
    const out = this.at(at)
    this.tone({ freq: freq * this.rng.range(0.9, 1.1), to: freq * 0.6, duration: 0.09, gain: 0.22 * strength, type }, out)
    this.noise({ duration: 0.08, gain: 0.2 * strength, filter: 'bandpass', freq: noise }, out)
  }

  place(material: MaterialType, at: Emitter) {
    const { freq, type, noise } = MATERIAL_TONES[material]
    const out = this.at(at)
    this.tone({ freq: freq * 1.3 * this.rng.range(0.95, 1.05), to: freq * 0.9, duration: 0.07, gain: 0.26, type }, out)
    this.noise({ duration: 0.06, gain: 0.26, filter: 'bandpass', freq: noise * 1.3 }, out)
  }

  /** Grincement montant à l'ouverture, claquement à la fermeture. */
  door(material: MaterialType, at: Emitter, open: boolean) {
    const { freq, noise } = MATERIAL_TONES[material]
    const out = this.at(at)
    this.tone({ freq: open ? freq * 0.8 : freq * 1.1, to: open ? freq * 1.2 : freq * 0.5, duration: 0.12, gain: 0.2, type: 'triangle' }, out)
    this.noise({ duration: 0.07, gain: open ? 0.14 : 0.28, filter: 'bandpass', freq: noise, delay: open ? 0 : 0.05 }, out)
  }

  shatter(material: MaterialType, at: Emitter) {
    const out = this.at(at)
    this.noise({ duration: 0.36, gain: 0.42, filter: 'lowpass', freq: MATERIAL_TONES[material].noise * 1.6, to: 200 }, out)
    this.tone({ freq: 120, to: 45, duration: 0.2, gain: 0.32, type: 'triangle' }, out)
  }

  footstep(at: Emitter) {
    this.noise({ duration: 0.06, gain: 0.13, filter: 'lowpass', freq: this.rng.range(420, 640) }, this.at(at))
  }

  jump(at: Emitter) {
    this.noise({ duration: 0.12, gain: 0.12, filter: 'bandpass', freq: 380, to: 760 }, this.at(at))
  }

  reload(at: Emitter) {
    const out = this.at(at)
    this.noise({ duration: 0.04, gain: 0.24, filter: 'highpass', freq: 2200 }, out)
    this.noise({ duration: 0.05, gain: 0.24, filter: 'highpass', freq: 1500, delay: 0.13 }, out)
  }

  drink(at: Emitter) {
    this.tone({ freq: 380, to: 940, duration: 0.4, gain: 0.24, type: 'sine' }, this.at(at))
  }

  /** Sortie atténuée et panoramique selon la position de la source. */
  private at({ x, z }: Emitter): AudioNode | null {
    if (!this.context || !this.master) return null
    const dx = x - this.listener.x
    const dz = z - this.listener.z
    const distance = Math.hypot(dx, dz)
    const gain = this.context.createGain()
    gain.gain.value = 1 / (1 + distance / HALF_DISTANCE)
    const pan = this.context.createStereoPanner()
    // Composante de la source vers la droite de l'auditeur.
    const right = dx * Math.cos(this.listener.yaw) - dz * Math.sin(this.listener.yaw)
    pan.pan.value = distance > 0.5 ? (right / distance) * MAX_PAN : 0
    gain.connect(pan).connect(this.master)
    return gain
  }

  private tone({ freq, to, duration, gain, type = 'sine', delay = 0 }: Tone, out: AudioNode | null) {
    if (!this.context || !out) return
    const start = this.context.currentTime + delay
    const oscillator = this.context.createOscillator()
    oscillator.type = type
    oscillator.frequency.setValueAtTime(freq, start)
    if (to) oscillator.frequency.exponentialRampToValueAtTime(to, start + duration)
    oscillator.connect(this.envelope(start, duration, gain, out))
    oscillator.start(start)
    oscillator.stop(start + duration)
  }

  private noise({ duration, gain, filter, freq, to, delay = 0 }: Noise, out: AudioNode | null) {
    if (!this.context || !out) return
    const start = this.context.currentTime + delay
    const source = this.context.createBufferSource()
    source.buffer = this.noiseBuffer
    const biquad = this.context.createBiquadFilter()
    biquad.type = filter
    biquad.frequency.setValueAtTime(freq, start)
    if (to) biquad.frequency.exponentialRampToValueAtTime(to, start + duration)
    source.connect(biquad).connect(this.envelope(start, duration, gain, out))
    source.start(start, this.rng.range(0, NOISE_DURATION - duration))
    source.stop(start + duration)
  }

  private envelope(start: number, duration: number, peak: number, out: AudioNode) {
    const node = this.context!.createGain()
    node.gain.setValueAtTime(peak, start)
    node.gain.exponentialRampToValueAtTime(0.001, start + duration)
    node.connect(out)
    return node
  }
}
