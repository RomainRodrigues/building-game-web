/**
 * Matériaux de construction : logique PURE.
 *
 * Une pièce apparaît avec une partie de ses points de vie puis se renforce pendant
 * sa construction : le bois protège tout de suite, le métal tient plus longtemps.
 */
import { CONFIG } from '../config'
import type { PieceType } from './BuildGrid'

export type MaterialType = 'wood' | 'stone' | 'metal'

export const MATERIAL_TYPES: readonly MaterialType[] = ['wood', 'stone', 'metal']

interface MaterialDef {
  /** Points de vie d'un mur terminé, et à l'instant de la pose. */
  readonly maxHp: number
  readonly initialHp: number
  /** Durée de construction (s). */
  readonly buildTime: number
}

export const MATERIALS: Readonly<Record<MaterialType, MaterialDef>> = {
  wood: { maxHp: 150, initialHp: 90, buildTime: 4 },
  stone: { maxHp: 300, initialHp: 100, buildTime: 11 },
  metal: { maxHp: 500, initialHp: 110, buildTime: 20 },
}

/** Les pièces horizontales et inclinées sont un peu plus fragiles que les murs. */
const NON_WALL_FACTOR = 0.93

export function maxHpOf(material: MaterialType, type: PieceType) {
  const { maxHp } = MATERIALS[material]
  return type === 'wall' ? maxHp : Math.round(maxHp * NON_WALL_FACTOR)
}

/** Points de vie gagnés pendant `dt`, pour une pièce encore en construction. */
export function growthOver(material: MaterialType, type: PieceType, dt: number) {
  const { initialHp, buildTime } = MATERIALS[material]
  return ((maxHpOf(material, type) - initialHp) / buildTime) * dt
}

export function nextMaterial(material: MaterialType): MaterialType {
  return MATERIAL_TYPES[(MATERIAL_TYPES.indexOf(material) + 1) % MATERIAL_TYPES.length]!
}

/** Réserve de matériaux d'un personnage. */
export class ResourceBag {
  readonly amounts: Record<MaterialType, number> = { wood: 0, stone: 0, metal: 0 }

  constructor(readonly infinite = false) {}

  fill(amount: number) {
    for (const material of MATERIAL_TYPES) this.amounts[material] = amount
  }

  add(material: MaterialType, amount: number) {
    this.amounts[material] = Math.min(CONFIG.build.maxResource, this.amounts[material] + amount)
  }

  canAfford(material: MaterialType) {
    return this.infinite || this.amounts[material] >= CONFIG.build.cost
  }

  /** Dépense le coût d'une pièce. Renvoie `false` si la réserve est insuffisante. */
  spend(material: MaterialType) {
    if (!this.canAfford(material)) return false
    if (!this.infinite) this.amounts[material] -= CONFIG.build.cost
    return true
  }

  /** Premier matériau disponible à partir de `preferred`, ou `null`. */
  firstAffordable(preferred: MaterialType): MaterialType | null {
    let material = preferred
    for (let i = 0; i < MATERIAL_TYPES.length; i++) {
      if (this.canAfford(material)) return material
      material = nextMaterial(material)
    }
    return null
  }
}
