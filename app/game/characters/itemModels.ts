import * as THREE from 'three/webgpu'
import type { ItemId } from '../combat/items'

/** Objet tenu en main ou plan de construction. */
export type HeldModel = ItemId | 'blueprint'

/** Modèle tenu : canon vers -Z, origine à la poignée. */
export interface ItemModel {
  readonly object: THREE.Group
  /** Position de la main gauche, dans le repère du modèle. */
  readonly leftGrip: THREE.Vector3
  /** Bout du canon, dans le repère du modèle. */
  readonly muzzle: THREE.Vector3
}

type Vec = readonly [number, number, number]
type Part = readonly [shape: 'box' | 'tube' | 'ball', color: string, size: Vec, position: Vec, rotation?: Vec]

const STEEL = '#39424e'
const DARK = '#22282f'
const GRIP = '#6b4a33'

interface Blueprint {
  readonly parts: readonly Part[]
  readonly leftGrip: Vec
  readonly muzzle: Vec
}

/** Un `tube` est un cylindre couché le long de Z : [rayon, rayon, longueur]. */
const BLUEPRINTS: Readonly<Record<HeldModel, Blueprint>> = {
  pickaxe: {
    parts: [
      ['tube', GRIP, [0.03, 0.03, 0.95], [0, 0, -0.25]],
      ['box', '#4fc3ff', [0.07, 0.62, 0.09], [0, 0, -0.68]],
      ['box', '#e9f6ff', [0.05, 0.16, 0.06], [0, 0.36, -0.64], [0.5, 0, 0]],
      ['box', '#e9f6ff', [0.05, 0.16, 0.06], [0, -0.36, -0.64], [-0.5, 0, 0]],
    ],
    leftGrip: [0, 0, 0.12],
    muzzle: [0, 0, -0.7],
  },
  rifle: {
    parts: [
      ['box', STEEL, [0.075, 0.13, 0.5], [0, 0.07, -0.14]],
      ['tube', DARK, [0.02, 0.02, 0.36], [0, 0.09, -0.55]],
      ['box', '#4b86c9', [0.085, 0.08, 0.26], [0, 0.06, -0.36]],
      ['box', DARK, [0.055, 0.22, 0.09], [0, -0.08, -0.2], [0.25, 0, 0]],
      ['box', DARK, [0.06, 0.12, 0.24], [0, 0.04, 0.2]],
      ['box', GRIP, [0.05, 0.14, 0.06], [0, -0.05, 0.02], [-0.3, 0, 0]],
      ['box', DARK, [0.03, 0.05, 0.12], [0, 0.16, -0.12]],
    ],
    leftGrip: [0, 0.02, -0.36],
    muzzle: [0, 0.09, -0.74],
  },
  shotgun: {
    parts: [
      ['tube', DARK, [0.028, 0.028, 0.62], [0, 0.1, -0.44]],
      ['tube', STEEL, [0.024, 0.024, 0.5], [0, 0.04, -0.38]],
      ['box', '#e2783e', [0.085, 0.08, 0.2], [0, 0.04, -0.42]],
      ['box', STEEL, [0.08, 0.13, 0.28], [0, 0.07, -0.05]],
      ['box', '#a55a2c', [0.06, 0.12, 0.3], [0, 0.0, 0.2], [0.2, 0, 0]],
    ],
    leftGrip: [0, 0.02, -0.42],
    muzzle: [0, 0.1, -0.76],
  },
  smg: {
    parts: [
      ['box', STEEL, [0.075, 0.12, 0.34], [0, 0.07, -0.1]],
      ['tube', DARK, [0.026, 0.026, 0.2], [0, 0.08, -0.36]],
      ['box', '#8b5cf6', [0.082, 0.05, 0.22], [0, 0.11, -0.12]],
      ['box', DARK, [0.045, 0.26, 0.06], [0, -0.1, -0.14]],
      ['box', GRIP, [0.05, 0.13, 0.06], [0, -0.05, 0.05], [-0.3, 0, 0]],
    ],
    leftGrip: [0, -0.06, -0.15],
    muzzle: [0, 0.08, -0.48],
  },
  sniper: {
    parts: [
      ['tube', DARK, [0.02, 0.02, 0.8], [0, 0.09, -0.7]],
      ['box', '#4c6b3c', [0.08, 0.11, 0.62], [0, 0.05, -0.16]],
      ['box', '#4c6b3c', [0.06, 0.14, 0.28], [0, 0.0, 0.26], [0.12, 0, 0]],
      ['tube', DARK, [0.038, 0.038, 0.3], [0, 0.2, -0.1]],
      ['box', DARK, [0.1, 0.05, 0.06], [0, 0.09, -1.1]],
    ],
    leftGrip: [0, 0.0, -0.38],
    muzzle: [0, 0.09, -1.14],
  },
  shield: {
    parts: [
      ['ball', '#3fb8ff', [0.13, 0.13, 0.13], [0, 0.06, -0.06]],
      ['tube', '#dff5ff', [0.045, 0.045, 0.14], [0, 0.2, -0.06], [Math.PI / 2, 0, 0]],
      ['box', '#8a5a35', [0.07, 0.05, 0.07], [0, 0.29, -0.06]],
    ],
    leftGrip: [-0.12, 0.02, -0.06],
    muzzle: [0, 0.3, -0.06],
  },
  blueprint: {
    parts: [
      ['box', '#2f7fd1', [0.44, 0.02, 0.32], [-0.1, 0.03, -0.12], [0.35, 0, 0]],
      ['box', '#d7ecff', [0.34, 0.022, 0.012], [-0.1, 0.045, -0.08], [0.35, 0, 0]],
      ['box', '#d7ecff', [0.012, 0.022, 0.22], [-0.16, 0.035, -0.12], [0.35, 0, 0]],
      ['tube', '#d7ecff', [0.02, 0.02, 0.18], [0.1, 0.1, -0.12], [0.6, 0.3, 0]],
    ],
    leftGrip: [-0.28, 0.0, -0.1],
    muzzle: [0, 0, -0.3],
  },
}

/** Modèles d'un personnage. L'appelant libère les ressources avec `dispose`. */
export function createItemModels() {
  const resources: { dispose(): void }[] = []
  const materials = new Map<string, THREE.Material>()
  const material = (color: string) => {
    let existing = materials.get(color)
    if (!existing) {
      existing = new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.1 })
      materials.set(color, existing)
      resources.push(existing)
    }
    return existing
  }

  const build = ({ parts, leftGrip, muzzle }: Blueprint): ItemModel => {
    const object = new THREE.Group()
    for (const [shape, color, [a, b, c], position, rotation] of parts) {
      const geometry = shape === 'box'
        ? new THREE.BoxGeometry(a, b, c)
        : shape === 'ball' ? new THREE.SphereGeometry(a, 14, 10) : new THREE.CylinderGeometry(a, b, c, 10).rotateX(Math.PI / 2)
      resources.push(geometry)
      const mesh = new THREE.Mesh(geometry, material(color))
      mesh.position.set(...position)
      if (rotation) mesh.rotation.set(...rotation)
      mesh.castShadow = true
      object.add(mesh)
    }
    return { object, leftGrip: new THREE.Vector3(...leftGrip), muzzle: new THREE.Vector3(...muzzle) }
  }

  const models = Object.fromEntries(
    Object.entries(BLUEPRINTS).map(([id, blueprint]) => [id, build(blueprint)]),
  ) as Record<HeldModel, ItemModel>
  return {
    models,
    dispose: () => {
      for (const resource of resources) resource.dispose()
    },
  }
}
