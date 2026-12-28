/** Armes et objets : données et calculs PURS (dégâts, portée, dispersion). */
import { CONFIG } from '../config'

export type ItemId = 'pickaxe' | 'rifle' | 'shotgun' | 'smg' | 'sniper' | 'shield'

interface BaseItem {
  readonly id: ItemId
  readonly label: string
  /** Délai avant de pouvoir utiliser l'objet après l'avoir sorti (s). */
  readonly equipTime: number
}

export interface GunDef extends BaseItem {
  readonly kind: 'gun'
  /** Dégâts par projectile à courte portée. */
  readonly damage: number
  readonly pellets: number
  readonly headMultiplier: number
  /** Dégâts par projectile contre les constructions. */
  readonly structureDamage: number
  /** Délai entre deux tirs (s). */
  readonly fireDelay: number
  readonly automatic: boolean
  readonly magazine: number
  readonly reserve: number
  readonly reloadTime: number
  /** Rechargement cartouche par cartouche, interruptible par un tir. */
  readonly shellReload: boolean
  /** Demi-angle du cône de dispersion (rad) : au repos, ajouté par tir, maximum. */
  readonly spread: number
  readonly bloomPerShot: number
  readonly maxBloom: number
  /** Distances de début et de fin de perte de dégâts, et facteur final. */
  readonly falloffStart: number
  readonly falloffEnd: number
  readonly minFactor: number
  /** Recul vertical de la caméra (rad). */
  readonly recoil: number
  /** Champ de vision en visant, relatif au champ normal. */
  readonly zoom: number
  readonly scoped: boolean
}

export interface MeleeDef extends BaseItem {
  readonly kind: 'melee'
  readonly damage: number
  readonly structureDamage: number
  readonly fireDelay: number
  readonly reach: number
}

export interface ConsumableDef extends BaseItem {
  readonly kind: 'consumable'
  readonly shield: number
  readonly useTime: number
  readonly count: number
}

export type ItemDef = GunDef | MeleeDef | ConsumableDef

export const ITEMS = {
  pickaxe: {
    kind: 'melee', id: 'pickaxe', label: 'Pioche', equipTime: 0.15,
    damage: 20, structureDamage: 55, fireDelay: 0.5, reach: 3.2,
  },
  rifle: {
    kind: 'gun', id: 'rifle', label: 'Fusil d\'assaut', equipTime: 0.3,
    damage: 32, pellets: 1, headMultiplier: 1.5, structureDamage: 32, fireDelay: 0.18, automatic: true,
    magazine: 30, reserve: 180, reloadTime: 2.2, shellReload: false,
    spread: 0.006, bloomPerShot: 0.006, maxBloom: 0.03,
    falloffStart: 45, falloffEnd: 90, minFactor: 0.6, recoil: 0.008, zoom: 0.72, scoped: false,
  },
  shotgun: {
    kind: 'gun', id: 'shotgun', label: 'Fusil à pompe', equipTime: 0.4,
    damage: 10, pellets: 10, headMultiplier: 1.75, structureDamage: 9, fireDelay: 0.95, automatic: false,
    magazine: 5, reserve: 40, reloadTime: 0.65, shellReload: true,
    spread: 0.052, bloomPerShot: 0, maxBloom: 0,
    falloffStart: 7, falloffEnd: 20, minFactor: 0.15, recoil: 0.045, zoom: 0.85, scoped: false,
  },
  smg: {
    kind: 'gun', id: 'smg', label: 'Mitraillette', equipTime: 0.25,
    damage: 18, pellets: 1, headMultiplier: 1.5, structureDamage: 20, fireDelay: 0.085, automatic: true,
    magazine: 30, reserve: 240, reloadTime: 1.8, shellReload: false,
    spread: 0.018, bloomPerShot: 0.004, maxBloom: 0.03,
    falloffStart: 14, falloffEnd: 40, minFactor: 0.45, recoil: 0.005, zoom: 0.8, scoped: false,
  },
  sniper: {
    kind: 'gun', id: 'sniper', label: 'Sniper', equipTime: 0.5,
    damage: 105, pellets: 1, headMultiplier: 2, structureDamage: 105, fireDelay: 1.5, automatic: false,
    magazine: 1, reserve: 14, reloadTime: 2.4, shellReload: false,
    spread: 0.05, bloomPerShot: 0, maxBloom: 0,
    falloffStart: 200, falloffEnd: 260, minFactor: 0.9, recoil: 0.06, zoom: 0.24, scoped: true,
  },
  shield: {
    kind: 'consumable', id: 'shield', label: 'Potion de bouclier', equipTime: 0.2,
    shield: 50, useTime: 2, count: 3,
  },
} as const satisfies Record<ItemId, ItemDef>

export function itemDef(id: ItemId): ItemDef {
  return ITEMS[id]
}

/** Équipement de départ, dans l'ordre des emplacements 1 à 6. */
export const LOADOUT: readonly ItemId[] = ['pickaxe', 'rifle', 'shotgun', 'smg', 'sniper', 'shield']

/** Dégâts d'un projectile sur un personnage, selon la distance et la zone touchée. */
export function pelletDamage(gun: GunDef, distance: number, headshot: boolean) {
  const progress = (distance - gun.falloffStart) / (gun.falloffEnd - gun.falloffStart)
  const factor = 1 - Math.min(1, Math.max(0, progress)) * (1 - gun.minFactor)
  return gun.damage * factor * (headshot ? gun.headMultiplier : 1)
}

export interface Stance {
  readonly aiming: boolean
  readonly airborne: boolean
  readonly moving: boolean
  readonly crouched: boolean
}

/** Demi-angle de dispersion courant (rad). */
export function spreadOf(gun: GunDef, bloom: number, stance: Stance) {
  // Une lunette est parfaitement précise, mais seulement en visant.
  if (gun.scoped && stance.aiming) return 0
  const C = CONFIG.combat
  // Le cône d'un fusil à pompe est fixe : ses plombs doivent rester prévisibles.
  if (gun.pellets > 1) return gun.spread * (stance.aiming ? 0.85 : 1)
  let spread = gun.spread + bloom
  if (stance.airborne) spread *= C.airSpread
  else if (stance.crouched) spread *= C.crouchSpread
  else if (stance.moving) spread *= C.moveSpread
  return stance.aiming ? spread * C.aimSpread : spread
}
