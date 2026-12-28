/**
 * Matériaux des constructions. La géométrie d'une pièce est partagée par toutes ses
 * semblables : c'est le GPU qui montre, pour chaque mesh, les éléments déjà posés
 * (`mesh.userData.progress`), et le plan bleu de ceux qui manquent encore.
 */
import * as THREE from 'three/webgpu'
import { attribute, clamp, color, positionLocal, select, texture, userData, vec3 } from 'three/tsl'
import { createMaterialTextures } from '../world/textures'
import { MATERIAL_TYPES, type MaterialType } from './materials'
import { ORDER_ATTRIBUTE } from './pieceGeometry'

export interface PieceMaterials {
  readonly intact: THREE.Material
  readonly damaged: THREE.Material
  /** Éléments pas encore posés. */
  readonly blueprint: THREE.Material
}

const BLUEPRINT_COLOR = '#2f9bff'
const BLUEPRINT_OPACITY = 0.5
/** Part de la construction pendant laquelle un élément vient se poser, et d'où il tombe (m). */
const LANDING_WINDOW = 0.05
const LANDING_DROP = 0.35

/** Valeur de `userData.progress` pour une pièce construite à `ratio` (0 à 1). */
export function buildProgress(ratio: number) {
  return ratio * (1 + LANDING_WINDOW)
}

export class PieceMaterialSet {
  private readonly textures = createMaterialTextures()
  private readonly sets: Record<MaterialType, PieceMaterials>

  constructor() {
    this.sets = { wood: this.create('wood'), stone: this.create('stone'), metal: this.create('metal') }
  }

  get(type: MaterialType) {
    return this.sets[type]
  }

  dispose() {
    for (const type of MATERIAL_TYPES) {
      this.textures[type].intact.dispose()
      this.textures[type].damaged.dispose()
      for (const material of Object.values(this.sets[type])) material.dispose()
    }
  }

  private create(type: MaterialType): PieceMaterials {
    // Les types de Three.js ne disent pas que ce nœud est un nombre comme un autre.
    const progress = userData('progress', 'float') as unknown as THREE.Node<'float'>
    // 0 : l'élément n'est pas là. 1 : il est en place.
    const landed = clamp(progress.sub(attribute<'float'>(ORDER_ATTRIBUTE, 'float')).div(LANDING_WINDOW), 0, 1)
    const nowhere = vec3(0, 0, 0)
    const solid = (map: THREE.Texture) => {
      const material = new THREE.MeshStandardNodeMaterial({
        map, vertexColors: true, roughness: type === 'metal' ? 0.45 : 0.85, metalness: type === 'metal' ? 0.12 : 0,
      })
      const falling = positionLocal.add(vec3(0, landed.oneMinus().mul(LANDING_DROP), 0))
      material.positionNode = select(landed.greaterThan(0), falling, nowhere)
      return material
    }
    const { intact, damaged } = this.textures[type]
    const blueprint = new THREE.MeshBasicNodeMaterial({
      transparent: true, opacity: BLUEPRINT_OPACITY, depthWrite: false, side: THREE.DoubleSide,
    })
    blueprint.colorNode = texture(intact).rgb.mul(color(BLUEPRINT_COLOR))
    blueprint.positionNode = select(landed.lessThan(1), positionLocal, nowhere)
    return { intact: solid(intact), damaged: solid(damaged), blueprint }
  }
}
