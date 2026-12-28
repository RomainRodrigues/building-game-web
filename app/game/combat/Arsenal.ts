/**
 * Équipement d'un personnage : logique PURE (munitions, cadence, rechargement,
 * dispersion). Joueur et bot utilisent exactement les mêmes règles.
 */
import { itemDef, LOADOUT, type ItemDef, type ItemId } from './items'

export interface SlotState {
  readonly id: ItemId
  /** Munitions chargées, ou nombre d'unités d'un consommable. */
  ammo: number
  reserve: number
}

export interface TriggerInput {
  /** Gâchette maintenue, et enfoncée à ce tick. */
  readonly held: boolean
  readonly pressed: boolean
  readonly reload: boolean
}

export type ArsenalEvent = 'shot' | 'swing' | 'consumed' | 'empty' | 'reload' | null

/** Vitesse de résorption de la dispersion accumulée (rad/s). */
const BLOOM_RECOVERY = 0.06
/** Mémoire d'un clic fait un peu trop tôt (s) : le tir part dès que possible. */
const TRIGGER_BUFFER = 0.15

export class Arsenal {
  readonly slots: SlotState[]
  active = 0
  bloom = 0
  private cooldown = 0
  private reloadLeft = 0
  private useLeft = 0
  private buffered = 0

  constructor(private readonly infiniteAmmo = false) {
    this.slots = LOADOUT.map(createSlot)
  }

  get slot(): SlotState {
    return this.slots[this.active]!
  }

  get def(): ItemDef {
    return itemDef(this.slot.id)
  }

  get reloading() {
    return this.reloadLeft > 0
  }

  get using() {
    return this.useLeft > 0
  }

  /** Avancement (0..1) du rechargement ou de la consommation en cours, sinon `null`. */
  get progress(): number | null {
    const def = this.def
    if (def.kind === 'gun' && this.reloading) return 1 - this.reloadLeft / def.reloadTime
    if (def.kind === 'consumable' && this.using) return 1 - this.useLeft / def.useTime
    return null
  }

  reset() {
    this.slots.forEach((slot, i) => Object.assign(slot, createSlot(LOADOUT[i]!)))
    this.select(1)
    this.cooldown = 0
  }

  select(index: number) {
    if (index < 0 || index >= this.slots.length || index === this.active) return false
    this.active = index
    this.interrupt()
    this.bloom = 0
    // Changer d'arme n'annule pas la cadence, mais impose le temps de sortie.
    this.cooldown = this.def.equipTime
    return true
  }

  selectItem(id: ItemId) {
    return this.select(this.slots.findIndex((slot) => slot.id === id))
  }

  cycle(step: number) {
    const count = this.slots.length
    return this.select((((this.active + step) % count) + count) % count)
  }

  /** Interrompt rechargement et consommation (changement d'arme, construction...). */
  interrupt() {
    this.reloadLeft = 0
    this.useLeft = 0
    this.buffered = 0
  }

  /** Avance d'un tick. `shieldFull` empêche de gâcher une potion. */
  update(dt: number, trigger: TriggerInput, shieldFull: boolean): ArsenalEvent {
    this.cooldown = Math.max(0, this.cooldown - dt)
    this.bloom = Math.max(0, this.bloom - BLOOM_RECOVERY * dt)
    this.buffered = trigger.pressed ? TRIGGER_BUFFER : Math.max(0, this.buffered - dt)
    const def = this.def
    switch (def.kind) {
      case 'melee':
        if (!trigger.held || this.cooldown > 0) return null
        this.cooldown = def.fireDelay
        return 'swing'
      case 'consumable':
        return this.updateConsumable(dt, trigger.held, shieldFull, def.useTime)
      case 'gun':
        return this.updateGun(dt, trigger, def)
    }
  }

  private updateConsumable(dt: number, held: boolean, shieldFull: boolean, useTime: number): ArsenalEvent {
    if (!this.using) {
      if (held && this.cooldown <= 0 && this.slot.ammo > 0 && !shieldFull) this.useLeft = useTime
      return null
    }
    this.useLeft -= dt
    if (this.useLeft > 0) return null
    this.useLeft = 0
    if (!this.infiniteAmmo) this.slot.ammo--
    return 'consumed'
  }

  private updateGun(dt: number, trigger: TriggerInput, def: Extract<ItemDef, { kind: 'gun' }>): ArsenalEvent {
    const slot = this.slot
    const wantsShot = def.automatic ? trigger.held || this.buffered > 0 : this.buffered > 0

    // Une arme chargée cartouche par cartouche peut tirer pendant le rechargement.
    if (this.reloading && def.shellReload && wantsShot && slot.ammo > 0) this.reloadLeft = 0

    if (this.reloading) {
      this.reloadLeft -= dt
      if (this.reloadLeft > 0) return null
      this.finishReload(def.shellReload ? 1 : def.magazine, def.magazine)
      const more = def.shellReload && slot.ammo < def.magazine && slot.reserve > 0
      this.reloadLeft = more ? def.reloadTime : 0
      return more ? 'reload' : null
    }

    if (trigger.reload && this.startReload(def)) return 'reload'
    if (!wantsShot || this.cooldown > 0) return null
    if (slot.ammo <= 0) {
      this.buffered = 0
      return this.startReload(def) ? 'reload' : trigger.pressed ? 'empty' : null
    }
    slot.ammo--
    this.buffered = 0
    this.cooldown = def.fireDelay
    return 'shot'
  }

  /** À appeler après avoir calculé la direction du tir. */
  addBloom() {
    const def = this.def
    if (def.kind === 'gun') this.bloom = Math.min(def.maxBloom, this.bloom + def.bloomPerShot)
  }

  private startReload(def: Extract<ItemDef, { kind: 'gun' }>) {
    if (this.slot.ammo >= def.magazine || this.slot.reserve <= 0) return false
    this.reloadLeft = def.reloadTime
    return true
  }

  private finishReload(amount: number, magazine: number) {
    const slot = this.slot
    const loaded = Math.min(amount, magazine - slot.ammo, slot.reserve)
    slot.ammo += loaded
    if (!this.infiniteAmmo) slot.reserve -= loaded
  }
}

function createSlot(id: ItemId): SlotState {
  const def = itemDef(id)
  if (def.kind === 'gun') return { id, ammo: def.magazine, reserve: def.reserve }
  return { id, ammo: def.kind === 'consumable' ? def.count : 0, reserve: 0 }
}
