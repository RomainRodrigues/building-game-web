import { CONFIG } from '../config'

export type GameMode = 'duel' | 'boxfight' | 'freebuild'
export type Difficulty = 'easy' | 'normal' | 'hard'

export interface StormPlan {
  readonly startRadius: number
  readonly endRadius: number
  /** Attente avant le rétrécissement, puis durée du rétrécissement (s). */
  readonly delay: number
  readonly duration: number
  readonly damagePerSecond: number
}

export interface ModeDef {
  readonly label: string
  readonly infinite: boolean
  readonly startResources: number
  readonly storm: StormPlan | null
  /** Case de départ de chaque joueur : le joueur regarde vers -Z, l'adversaire vers +Z. */
  readonly playerCell: readonly [number, number]
  readonly opponentCell: readonly [number, number]
  /** Chaque joueur commence dans une boîte de quatre murs et un toit. */
  readonly startBoxed: boolean
}

export const MODES: Readonly<Record<GameMode, ModeDef>> = {
  duel: {
    label: 'Duel 1v1',
    infinite: false,
    startResources: 300,
    storm: { startRadius: 60, endRadius: 7, delay: 45, duration: 75, damagePerSecond: 5 },
    playerCell: [0, 5],
    opponentCell: [0, -6],
    startBoxed: false,
  },
  boxfight: {
    label: 'Box Fight',
    infinite: false,
    startResources: CONFIG.build.maxResource,
    storm: { startRadius: 19, endRadius: 6, delay: 60, duration: 40, damagePerSecond: 8 },
    playerCell: [0, 1],
    opponentCell: [0, -2],
    startBoxed: true,
  },
  freebuild: {
    label: 'Construction libre',
    infinite: true,
    startResources: CONFIG.build.maxResource,
    storm: null,
    playerCell: [0, 2],
    opponentCell: [0, -4],
    startBoxed: false,
  },
}

export function isGameMode(value: unknown): value is GameMode {
  return typeof value === 'string' && Object.hasOwn(MODES, value)
}

export function isDifficulty(value: unknown): value is Difficulty {
  return value === 'easy' || value === 'normal' || value === 'hard'
}

/** Rayon de la zone sûre `elapsed` secondes après le début de la manche. */
export function stormRadius(plan: StormPlan, elapsed: number) {
  const progress = Math.min(1, Math.max(0, (elapsed - plan.delay) / plan.duration))
  return plan.startRadius + (plan.endRadius - plan.startRadius) * progress
}
