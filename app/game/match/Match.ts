import { CONFIG } from '../config'

export type MatchPhase = 'countdown' | 'playing' | 'roundEnd' | 'matchEnd'
export type Side = 'player' | 'opponent'
export type MatchEvent = 'countdownTick' | 'roundStart' | 'nextRound' | 'matchEnd' | null

/** Déroulement d'une partie en manches : machine à états PURE. */
export class Match {
  phase: MatchPhase = 'countdown'
  round = 1
  readonly score: Record<Side, number> = { player: 0, opponent: 0 }
  /** Vainqueur de la dernière manche terminée. */
  roundWinner: Side | null = null
  /** Temps de jeu de la manche en cours (s). */
  elapsed = 0
  private timer: number = CONFIG.match.countdown

  /** Secondes entières restantes avant le début de la manche. */
  get countdown() {
    return this.phase === 'countdown' ? Math.ceil(this.timer) : 0
  }

  get winner(): Side | null {
    return this.phase === 'matchEnd' ? this.roundWinner : null
  }

  update(dt: number): MatchEvent {
    if (this.phase === 'playing') {
      this.elapsed += dt
      return null
    }
    if (this.phase === 'matchEnd') return null

    const before = Math.ceil(this.timer)
    this.timer -= dt
    if (this.phase === 'countdown') {
      if (this.timer <= 0) {
        this.phase = 'playing'
        return 'roundStart'
      }
      return Math.ceil(this.timer) < before ? 'countdownTick' : null
    }
    if (this.timer > 0) return null

    if (Math.max(this.score.player, this.score.opponent) >= CONFIG.match.roundsToWin) {
      this.phase = 'matchEnd'
      return 'matchEnd'
    }
    this.round++
    this.startCountdown()
    return 'nextRound'
  }

  /** Termine la manche en cours. Sans effet si elle est déjà terminée. */
  endRound(winner: Side) {
    if (this.phase !== 'playing') return false
    this.score[winner]++
    this.roundWinner = winner
    this.phase = 'roundEnd'
    this.timer = CONFIG.match.roundEndDelay
    return true
  }

  restart() {
    this.score.player = this.score.opponent = 0
    this.round = 1
    this.roundWinner = null
    this.startCountdown()
  }

  private startCountdown() {
    this.phase = 'countdown'
    this.timer = CONFIG.match.countdown
    this.elapsed = 0
  }
}
