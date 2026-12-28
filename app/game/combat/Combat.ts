import * as THREE from 'three/webgpu'
import type { BuildSystem, PieceView } from '../build/BuildSystem'
import type { Character } from '../characters/Character'
import { CONFIG } from '../config'
import type { RAPIER, RapierModule } from '../physics/rapier'
import { createRandom } from '../utils/random'
import type { Prop, Props } from '../world/Props'
import { pelletDamage, type GunDef, type MeleeDef } from './items'
import type { DamageResult } from './Vitals'

const SPREAD_SEED = 2024
const UP = new THREE.Vector3(0, 1, 0)

export type SolidTarget
  = | { readonly kind: 'piece', readonly piece: PieceView }
    | { readonly kind: 'prop', readonly prop: Prop }

/** Conséquences d'un tir, dans l'ordre où elles se produisent. */
export interface CombatListener {
  /** Trajectoire d'un projectile, jusqu'à son impact. */
  onTrace(shooter: Character, end: THREE.Vector3): void
  onCharacterHit(shooter: Character, victim: Character, result: DamageResult, head: boolean, point: THREE.Vector3): void
  onSolidHit(shooter: Character, target: SolidTarget, point: THREE.Vector3, destroyed: boolean, melee: boolean): void
}

interface CharacterHit {
  readonly victim: Character
  damage: number
  head: boolean
  readonly point: THREE.Vector3
}

/**
 * Tirs instantanés ("hitscan") et coups de pioche.
 *
 * Un tir part du viseur (la caméra pour le joueur) pour trouver le point visé, puis
 * des yeux du tireur vers ce point : on touche ce qu'on vise, sans jamais tirer à
 * travers un mur que seule la caméra contourne.
 */
export class Combat {
  private readonly rng = createRandom(SPREAD_SEED)
  private readonly ray: RAPIER.Ray
  private readonly eye = new THREE.Vector3()
  private readonly start = new THREE.Vector3()
  private readonly direction = new THREE.Vector3()
  private readonly point = new THREE.Vector3()
  private readonly side = new THREE.Vector3()
  private readonly lift = new THREE.Vector3()

  constructor(
    rapier: RapierModule,
    private readonly physics: RAPIER.World,
    private readonly characters: readonly Character[],
    private readonly build: BuildSystem,
    private readonly props: Props,
    private readonly listener: CombatListener,
  ) {
    this.ray = new rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 })
  }

  shoot(shooter: Character, gun: GunDef) {
    const spread = shooter.spread
    const hits: CharacterHit[] = []
    const pieces = new Map<string, { target: SolidTarget, damage: number, point: THREE.Vector3 }>()
    let propHit: { prop: Prop, damage: number, point: THREE.Vector3 } | null = null

    for (let i = 0; i < gun.pellets; i++) {
      this.scatter(shooter.aimDirection, spread)
      const hit = this.trace(shooter, CONFIG.combat.maxRange)
      this.listener.onTrace(shooter, this.point)
      if (!hit) continue

      const victim = this.characterOf(hit.collider)
      if (victim) {
        const head = victim.isHead(this.point)
        let entry = hits.find((h) => h.victim === victim)
        if (!entry) {
          entry = { victim, damage: 0, head: false, point: this.point.clone() }
          hits.push(entry)
        }
        entry.damage += pelletDamage(gun, this.eye.distanceTo(this.point), head)
        entry.head ||= head
        continue
      }
      const piece = this.build.pieceOfCollider(hit.collider.handle)
      if (piece) {
        const entry = pieces.get(piece.spec.key)
        if (entry) entry.damage += gun.structureDamage
        else pieces.set(piece.spec.key, { target: { kind: 'piece', piece }, damage: gun.structureDamage, point: this.point.clone() })
        continue
      }
      const prop = this.props.propOfCollider(hit.collider.handle)
      if (prop) {
        propHit ??= { prop, damage: 0, point: this.point.clone() }
        propHit.damage += gun.structureDamage
      }
    }

    for (const { victim, damage, head, point } of hits) {
      const result = victim.vitals.damage(Math.min(CONFIG.combat.maxShotDamage, damage))
      this.listener.onCharacterHit(shooter, victim, result, head, point)
    }
    for (const [key, { target, damage, point }] of pieces) {
      this.listener.onSolidHit(shooter, target, point, this.build.damage(key, damage), false)
    }
    if (propHit) {
      const { prop, damage, point } = propHit
      this.listener.onSolidHit(shooter, { kind: 'prop', prop }, point, this.props.damage(prop, damage), false)
    }
  }

  swing(attacker: Character, melee: MeleeDef) {
    this.direction.copy(attacker.aimDirection)
    const hit = this.trace(attacker, melee.reach)
    if (!hit) return
    const point = this.point.clone()
    const victim = this.characterOf(hit.collider)
    if (victim) {
      this.listener.onCharacterHit(attacker, victim, victim.vitals.damage(melee.damage), false, point)
      return
    }
    const piece = this.build.pieceOfCollider(hit.collider.handle)
    if (piece) {
      const destroyed = this.build.damage(piece.spec.key, melee.structureDamage)
      this.listener.onSolidHit(attacker, { kind: 'piece', piece }, point, destroyed, true)
      return
    }
    const prop = this.props.propOfCollider(hit.collider.handle)
    if (prop) {
      const destroyed = this.props.damage(prop, melee.structureDamage)
      this.listener.onSolidHit(attacker, { kind: 'prop', prop }, point, destroyed, true)
    }
  }

  /** Dévie `direction` dans un cône de demi-angle `spread`, uniformément sur le disque. */
  private scatter(aim: THREE.Vector3, spread: number) {
    this.direction.copy(aim)
    if (spread <= 0) return
    const radius = Math.tan(spread) * Math.sqrt(this.rng.next())
    const angle = this.rng.range(0, Math.PI * 2)
    this.side.crossVectors(aim, UP).normalize()
    this.lift.crossVectors(this.side, aim)
    this.direction
      .addScaledVector(this.side, Math.cos(angle) * radius)
      .addScaledVector(this.lift, Math.sin(angle) * radius)
      .normalize()
  }

  /**
   * Suit `direction` depuis le viseur du tireur. Place `point` sur l'impact (ou en bout
   * de portée, comptée depuis les yeux) et renvoie le collider touché.
   */
  private trace(shooter: Character, range: number) {
    shooter.eye(this.eye)
    // On ignore ce qui se trouve entre la caméra et le tireur.
    const offset = Math.max(0, this.start.subVectors(this.eye, shooter.aimOrigin).dot(this.direction))
    this.start.copy(shooter.aimOrigin).addScaledVector(this.direction, offset)
    const aimed = this.cast(this.start, this.direction, range, shooter)
    this.point.copy(this.start).addScaledVector(this.direction, aimed ? aimed.timeOfImpact : range)

    this.direction.subVectors(this.point, this.eye).normalize()
    const hit = this.cast(this.eye, this.direction, range, shooter)
    if (hit) this.point.copy(this.eye).addScaledVector(this.direction, hit.timeOfImpact)
    return hit
  }

  private cast(origin: THREE.Vector3, direction: THREE.Vector3, range: number, shooter: Character) {
    this.ray.origin = origin
    this.ray.dir = direction
    return this.physics.castRay(this.ray, range, true, undefined, undefined, shooter.motor.collider)
  }

  private characterOf(collider: RAPIER.Collider) {
    return this.characters.find((character) => character.motor.collider.handle === collider.handle)
  }
}
