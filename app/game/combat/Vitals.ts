import { CONFIG } from '../config'

export interface DamageResult {
  /** Dégâts réellement encaissés. */
  readonly dealt: number
  readonly shieldHit: boolean
  readonly shieldBroken: boolean
  readonly killed: boolean
}

/** Vie et bouclier : logique PURE. Le bouclier encaisse toujours en premier. */
export class Vitals {
  health: number = CONFIG.player.maxHealth
  shield: number = CONFIG.player.maxShield

  get alive() {
    return this.health > 0
  }

  reset() {
    this.health = CONFIG.player.maxHealth
    this.shield = CONFIG.player.maxShield
  }

  /** `ignoreShield` : chutes et tempête touchent directement la vie. */
  damage(amount: number, ignoreShield = false): DamageResult {
    if (!this.alive || amount <= 0) return { dealt: 0, shieldHit: false, shieldBroken: false, killed: false }
    const rounded = Math.max(1, Math.round(amount))
    const absorbed = ignoreShield ? 0 : Math.min(this.shield, rounded)
    this.shield -= absorbed
    const taken = Math.min(this.health, rounded - absorbed)
    this.health -= taken
    return {
      dealt: absorbed + taken,
      shieldHit: absorbed > 0,
      shieldBroken: absorbed > 0 && this.shield === 0,
      killed: !this.alive,
    }
  }

  addShield(amount: number) {
    this.shield = Math.min(CONFIG.player.maxShield, this.shield + amount)
  }
}
