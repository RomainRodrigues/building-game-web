import * as THREE from 'three/webgpu'
import { CONFIG } from '../config'
import type { MaterialType } from '../build/materials'
import type { RAPIER, RapierModule } from '../physics/rapier'
import { createRandom, type Random } from '../utils/random'

const MAP_SEED = 1337
/** Les décors restent à cette distance du bord de la carte. */
const PROP_BORDER = 10
/** Écart entre deux décors. */
const MIN_SPACING = 7
/** Durée de la secousse d'un décor frappé (s), et son amplitude (rad). */
const SHAKE_DURATION = 0.25
const SHAKE_ANGLE = 0.05

type PropKind = 'tree' | 'pine' | 'rock' | 'container' | 'crate'

const PROP_STATS: Record<PropKind, { material: MaterialType, hp: number }> = {
  tree: { material: 'wood', hp: 260 },
  pine: { material: 'wood', hp: 220 },
  rock: { material: 'stone', hp: 320 },
  container: { material: 'metal', hp: 600 },
  crate: { material: 'wood', hp: 120 },
}
/** Tirage pondéré des décors. */
const PROP_WEIGHTS: readonly (readonly [PropKind, number])[] = [
  ['tree', 0.32], ['pine', 0.2], ['rock', 0.24], ['container', 0.1], ['crate', 0.14],
]
const CONTAINER_COLORS = ['#e2583e', '#2f7fd1', '#f0b429', '#3aa66f'] as const

export interface Prop {
  readonly material: MaterialType
  readonly maxHp: number
  hp: number
  readonly object: THREE.Group
  readonly body: RAPIER.RigidBody
  readonly handle: number
  shake: number
}

/**
 * Décors destructibles : ils bloquent les tirs et donnent des matériaux à la pioche.
 * Ils reviennent tous à chaque manche (`reset`).
 */
export class Props {
  private readonly byCollider = new Map<number, Prop>()
  private readonly shaking = new Set<Prop>()
  private readonly disposables: { dispose(): void }[] = []
  private readonly materials = new Map<string, THREE.Material>()

  constructor(
    private readonly scene: THREE.Scene,
    private readonly rapier: RapierModule,
    private readonly physics: RAPIER.World,
    /** Zones sans décor, autour des points d'apparition. */
    private readonly clearZones: readonly THREE.Vector3[],
  ) {
    this.scatter(createRandom(MAP_SEED))
  }

  propOfCollider(handle: number) {
    return this.byCollider.get(handle) ?? null
  }

  /** Inflige des dégâts à un décor. Renvoie `true` s'il est détruit. */
  damage(prop: Prop, amount: number) {
    prop.hp -= amount
    prop.shake = SHAKE_DURATION
    this.shaking.add(prop)
    if (prop.hp > 0) return false
    prop.object.visible = false
    prop.body.setEnabled(false)
    return true
  }

  update(dt: number) {
    for (const prop of this.shaking) {
      prop.shake -= dt
      const strength = Math.max(0, prop.shake / SHAKE_DURATION)
      prop.object.rotation.z = Math.sin(prop.shake * 60) * SHAKE_ANGLE * strength
      if (prop.shake <= 0) this.shaking.delete(prop)
    }
  }

  reset() {
    for (const prop of this.byCollider.values()) {
      prop.hp = prop.maxHp
      prop.object.visible = true
      prop.body.setEnabled(true)
    }
  }

  dispose() {
    for (const resource of this.disposables) resource.dispose()
    for (const material of this.materials.values()) material.dispose()
  }

  private scatter(rng: Random) {
    const extent = CONFIG.world.halfSize - PROP_BORDER
    const placed: { x: number, z: number }[] = []
    for (let i = 0; i < CONFIG.world.propCount; i++) {
      // On consomme toujours les mêmes tirages, même pour un décor écarté.
      const x = rng.range(-extent, extent)
      const z = rng.range(-extent, extent)
      const kindRoll = rng.next()
      const size = rng.next()
      const angle = rng.range(0, Math.PI * 2)
      const nearSpawn = this.clearZones.some((p) => Math.hypot(x - p.x, z - p.z) < CONFIG.world.spawnClearRadius)
      const crowded = placed.some((p) => Math.hypot(x - p.x, z - p.z) < MIN_SPACING)
      if (nearSpawn || crowded) continue
      placed.push({ x, z })
      this.addProp(pickKind(kindRoll), x, z, size, angle)
    }
  }

  private addProp(kind: PropKind, x: number, z: number, size: number, angle: number) {
    const object = new THREE.Group()
    object.position.set(x, 0, z)
    object.rotation.y = angle
    const { shape, height } = this.buildModel(kind, object, size)
    this.scene.add(object)

    const half = angle / 2
    const body = this.physics.createRigidBody(
      this.rapier.RigidBodyDesc.fixed().setTranslation(x, 0, z).setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) }),
    )
    const collider = this.physics.createCollider(shape.setTranslation(0, height, 0), body)
    const { material, hp } = PROP_STATS[kind]
    this.byCollider.set(collider.handle, { material, maxHp: hp, hp, object, body, handle: collider.handle, shake: 0 })
  }

  /** Construit le modèle et renvoie sa forme de collision et la hauteur de son centre. */
  private buildModel(kind: PropKind, group: THREE.Group, size: number): { shape: RAPIER.ColliderDesc, height: number } {
    const { ColliderDesc } = this.rapier
    switch (kind) {
      case 'tree': {
        const height = 4 + size * 2
        this.part(group, new THREE.CylinderGeometry(0.28, 0.45, height, 8), '#8a5a35', [0, height / 2, 0])
        this.part(group, new THREE.IcosahedronGeometry(2.3, 1), '#4fae3d', [0, height + 0.9, 0])
        this.part(group, new THREE.IcosahedronGeometry(1.6, 1), '#64c44b', [1.2, height + 0.1, 0.6])
        this.part(group, new THREE.IcosahedronGeometry(1.5, 1), '#43993a', [-1.1, height + 0.3, -0.7])
        return { shape: ColliderDesc.cylinder(height / 2, 0.42), height: height / 2 }
      }
      case 'pine': {
        const height = 6 + size * 3
        this.part(group, new THREE.CylinderGeometry(0.22, 0.4, height * 0.5, 8), '#7a4c2d', [0, height * 0.25, 0])
        for (let i = 0; i < 3; i++) {
          this.part(group, new THREE.ConeGeometry(2.1 - i * 0.5, height * 0.38, 9), ['#2f8a55', '#379c60', '#41ad6b'][i]!, [0, height * (0.42 + i * 0.2), 0])
        }
        return { shape: ColliderDesc.cylinder(height / 2, 0.4), height: height / 2 }
      }
      case 'rock': {
        const radius = 1.1 + size * 1.5
        this.part(group, new THREE.DodecahedronGeometry(radius, 0), '#a3acb8', [0, radius * 0.5, 0])
        this.part(group, new THREE.DodecahedronGeometry(radius * 0.55, 0), '#8f98a6', [radius * 0.9, radius * 0.25, radius * 0.3])
        return { shape: ColliderDesc.ball(radius * 0.88), height: radius * 0.5 }
      }
      case 'container': {
        const color = CONTAINER_COLORS[Math.floor(size * CONTAINER_COLORS.length)]!
        this.part(group, new THREE.BoxGeometry(6, 2.6, 2.5), color, [0, 1.3, 0])
        for (let i = -5; i <= 5; i++) this.part(group, new THREE.BoxGeometry(0.16, 2.3, 2.62), color, [i * 0.52, 1.3, 0])
        for (const y of [0.08, 2.55]) this.part(group, new THREE.BoxGeometry(6.1, 0.16, 2.66), '#39434f', [0, y, 0])
        return { shape: ColliderDesc.cuboid(3.05, 1.3, 1.33), height: 1.3 }
      }
      case 'crate': {
        this.part(group, new THREE.BoxGeometry(1.5, 1.5, 1.5), '#d79a56', [0, 0.75, 0])
        for (const y of [0.1, 1.4]) this.part(group, new THREE.BoxGeometry(1.62, 0.2, 1.62), '#a66a34', [0, y, 0])
        return { shape: ColliderDesc.cuboid(0.8, 0.75, 0.8), height: 0.75 }
      }
    }
  }

  private part(group: THREE.Group, geometry: THREE.BufferGeometry, color: string, [x, y, z]: [number, number, number]) {
    this.disposables.push(geometry)
    let material = this.materials.get(color)
    if (!material) {
      material = new THREE.MeshStandardMaterial({ color, roughness: 0.85, flatShading: true })
      this.materials.set(color, material)
    }
    const mesh = new THREE.Mesh(geometry, material)
    mesh.position.set(x, y, z)
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
  }
}

function pickKind(roll: number): PropKind {
  let threshold = 0
  for (const [kind, weight] of PROP_WEIGHTS) {
    threshold += weight
    if (roll < threshold) return kind
  }
  return 'tree'
}
