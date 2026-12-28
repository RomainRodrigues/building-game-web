import type { PieceType } from './build/BuildGrid'
import type { MaterialType } from './build/materials'
import type { ItemId } from './combat/items'
import type { MatchPhase, Side } from './match/Match'
import type { GameMode } from './match/modes'

export interface HudSlot {
  readonly id: ItemId
  readonly ammo: number
  readonly reserve: number
}

export interface HudMatch {
  readonly phase: MatchPhase
  readonly round: number
  readonly countdown: number
  readonly score: Readonly<Record<Side, number>>
  readonly roundWinner: Side | null
  /** Secondes avant la fin du rétrécissement, et état de la zone. */
  readonly stormTimer: number
  readonly stormMoving: boolean
  readonly outsideStorm: boolean
}

/**
 * État exposé à l'interface Vue (HUD).
 * Volontairement petit et sérialisable : avec `HudEvent`, c'est le SEUL lien avec Vue.
 */
export interface HudState {
  readonly mode: GameMode
  readonly locked: boolean
  readonly health: number
  readonly shield: number
  readonly enemy: { readonly name: string, readonly health: number, readonly shield: number } | null
  readonly slots: readonly HudSlot[]
  readonly activeSlot: number
  /** Avancement (0..1) d'un rechargement ou d'une consommation. */
  readonly progress: number | null
  readonly scoped: boolean
  /** Pièce en main en mode construction, sinon `null`. */
  readonly piece: PieceType | null
  readonly material: MaterialType
  readonly resources: Readonly<Record<MaterialType, number>>
  readonly infinite: boolean
  readonly pieces: number
  /** Construction visée à portée : ses points de vie. */
  readonly target: { readonly hp: number, readonly maxHp: number, readonly material: MaterialType } | null
  /** Pièce en cours d'édition, ou `null`. */
  readonly editing: PieceType | null
  readonly editValid: boolean
  /** Porte visée à portée, ou `null`. */
  readonly door: 'open' | 'closed' | null
  readonly match: HudMatch | null
  readonly fps: number
  readonly backend: 'WebGPU' | 'WebGL2'
}

/** Événements ponctuels, affichés brièvement par le HUD. */
export type HudEvent
  = | { readonly type: 'hit', readonly amount: number, readonly head: boolean, readonly shield: boolean, readonly killed: boolean, readonly x: number, readonly y: number }
    /** Dégâts reçus : angle de la source par rapport au regard (rad, 0 = devant, positif = à droite). */
    | { readonly type: 'hurt', readonly angle: number | null }
    | { readonly type: 'kill', readonly killer: string | null, readonly victim: string, readonly weapon: string }
    | { readonly type: 'harvest', readonly material: MaterialType, readonly amount: number }
