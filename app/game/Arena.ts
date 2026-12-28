import * as THREE from 'three/webgpu'
import { roofSpec, wallSpec, type Dir, type PieceSpec } from './build/BuildGrid'
import { BuildSystem, type PieceView } from './build/BuildSystem'
import { NO_EDIT, type EditCode } from './build/Edit'
import type { MaterialType } from './build/materials'
import type { DoorState } from './build/PieceShapes'
import { Character, type CharacterOptions } from './characters/Character'
import { Combat, type SolidTarget } from './combat/Combat'
import type { DamageResult } from './combat/Vitals'
import type { ItemId } from './combat/items'
import { CONFIG } from './config'
import type { StormPlan } from './match/modes'
import { STATIC_ONLY, type RAPIER, type RapierModule } from './physics/rapier'
import { World } from './world/World'

/** Ce qui se passe dans l'arène : la présentation (sons, effets, HUD) s'y abonne. */
export type ArenaEvent
  = | { readonly type: 'shot', readonly shooter: Character, readonly item: ItemId }
    | { readonly type: 'trace', readonly shooter: Character, readonly end: THREE.Vector3 }
    | { readonly type: 'swing', readonly shooter: Character }
    | { readonly type: 'reload' | 'empty' | 'consumed' | 'jump', readonly character: Character }
    | {
      readonly type: 'characterHit'
      /** `null` : chute ou tempête. */
      readonly shooter: Character | null
      readonly victim: Character
      readonly result: DamageResult
      readonly head: boolean
      readonly point: THREE.Vector3
      readonly cause: ItemId | 'fall' | 'storm'
    }
    | {
      readonly type: 'solidHit'
      readonly shooter: Character
      readonly target: SolidTarget
      readonly point: THREE.Vector3
      readonly destroyed: boolean
      /** Matériaux récoltés à la pioche. */
      readonly harvested: number
    }
    | { readonly type: 'placed', readonly character: Character, readonly spec: PieceSpec, readonly material: MaterialType }
    | { readonly type: 'door', readonly spec: PieceSpec, readonly material: MaterialType, readonly open: boolean }
    | { readonly type: 'pieceRemoved', readonly piece: PieceView }

/** Fréquence des dégâts de tempête (s). */
const STORM_TICK = 1
const BOX_MATERIAL: MaterialType = 'stone'
const ALL_DIRS: readonly Dir[] = [0, 1, 2, 3]

/**
 * Simulation du jeu : physique, décor, constructions et personnages.
 * Elle ne connaît ni le clavier, ni la caméra, ni l'interface : elle consomme les
 * commandes des personnages et émet des événements.
 */
export class Arena {
  readonly world: World
  readonly build: BuildSystem
  readonly characters: Character[] = []
  onEvent?: (event: ArenaEvent) => void
  /** Zone sûre de la manche en cours, ou `null`. */
  storm: { radius: number, damagePerSecond: number } | null = null
  /** Personnages immobiles et sans arme (compte à rebours). */
  frozen = false

  private readonly combat: Combat
  private readonly sightRay: RAPIER.Ray
  private readonly sightDirection = new THREE.Vector3()
  private stormElapsed = 0

  constructor(
    private readonly scene: THREE.Scene,
    private readonly rapier: RapierModule,
    private readonly physics: RAPIER.World,
    spawns: readonly THREE.Vector3[],
    quality: 'low' | 'high',
  ) {
    this.world = new World(scene, rapier, physics, spawns, quality)
    this.build = new BuildSystem(scene, rapier, physics)
    this.build.onPieceRemoved = (piece) => this.emit({ type: 'pieceRemoved', piece })
    this.sightRay = new rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 })
    this.combat = new Combat(rapier, physics, this.characters, this.build, this.world.props, {
      onTrace: (shooter, end) => this.emit({ type: 'trace', shooter, end }),
      onCharacterHit: (shooter, victim, result, head, point) =>
        this.reportDamage(shooter, victim, result, head, point, shooter.arsenal.slot.id),
      onSolidHit: (shooter, target, point, destroyed, melee) => {
        const harvested = melee && target.kind === 'prop' ? CONFIG.combat.harvestAmount : 0
        if (target.kind === 'prop' && harvested > 0) shooter.resources.add(target.prop.material, harvested)
        this.emit({ type: 'solidHit', shooter, target, point, destroyed, harvested })
      },
    })
  }

  addCharacter(options: CharacterOptions, spawn: THREE.Vector3) {
    const character = new Character(this.scene, this.rapier, this.physics, options)
    character.spawn.copy(spawn)
    character.motor.teleport(spawn)
    this.characters.push(character)
    return character
  }

  /** Remet l'arène à neuf pour une manche. */
  reset(resources: number) {
    this.build.clear()
    this.world.props.reset()
    this.stormElapsed = 0
    for (const character of this.characters) character.respawn(resources)
    // Les rayons de visée lisent l'état du dernier pas de physique.
    this.physics.step()
  }

  /** Enferme un personnage dans une boîte dont il est propriétaire. */
  boxIn(owner: Character) {
    const cx = Math.floor(owner.spawn.x / CONFIG.build.tile)
    const cz = Math.floor(owner.spawn.z / CONFIG.build.tile)
    for (const dir of ALL_DIRS) this.build.place(wallSpec(cx, 0, cz, dir), owner.id, BOX_MATERIAL, true)
    this.build.place(roofSpec(cx, 1, cz), owner.id, BOX_MATERIAL, true)
  }

  setStorm(plan: StormPlan | null, radius: number) {
    this.storm = plan ? { radius, damagePerSecond: plan.damagePerSecond } : null
    this.world.setStormRadius(this.storm?.radius ?? null)
  }

  isOutsideStorm({ feet }: Character) {
    return this.storm !== null && Math.hypot(feet.x, feet.z) > this.storm.radius
  }

  update(dt: number) {
    for (const character of this.characters) {
      if (character.alive) this.updateCharacter(character, dt)
    }
    this.physics.step()
    this.build.update(dt)
    this.world.props.update(dt)
    if (!this.frozen) this.updateStorm(dt)
  }

  /** Pose une pièce au nom d'un personnage, en payant son coût. */
  buildFor(character: Character, spec: PieceSpec, preferred: MaterialType) {
    const material = character.resources.firstAffordable(preferred)
    if (!material || !this.build.place(spec, character.id, material)) return false
    character.resources.spend(material)
    character.arsenal.interrupt()
    this.makeRoomFor(spec, NO_EDIT)
    this.emit({ type: 'placed', character, spec, material })
    return true
  }

  editPiece(key: string, edit: EditCode) {
    const piece = this.build.getPiece(key)
    if (!piece || !this.build.applyEdit(key, edit)) return
    this.makeRoomFor(piece.spec, edit)
  }

  /** Ouvre ou ferme une porte à portée d'un personnage. Celles de l'adversaire s'ouvrent aussi. */
  useDoor(character: Character, key: string) {
    const piece = this.build.getPiece(key)
    const { feet } = character
    if (!piece || Math.hypot(piece.spec.x - feet.x, piece.spec.z - feet.z) > CONFIG.build.doorReach + CONFIG.build.tile / 2) return false
    const state = this.build.toggleDoor(key, feet)
    if (state === null) return false
    if (state === 'closed') this.makeRoomFor(piece.spec, piece.edit)
    this.emit({ type: 'door', spec: piece.spec, material: piece.material, open: state !== 'closed' })
    return true
  }

  /** Une pièce vient d'apparaître ou de changer de forme : personne ne doit rester coincé dedans. */
  private makeRoomFor(spec: PieceSpec, edit: EditCode, door: DoorState = 'closed') {
    for (const character of this.characters) {
      if (character.alive) character.makeRoomFor(spec, edit, door)
    }
  }

  /** Obstacle entre deux points : `null` si la vue est dégagée. */
  obstacleBetween(from: THREE.Vector3, to: THREE.Vector3): { piece: PieceView | null } | null {
    this.sightDirection.subVectors(to, from)
    const distance = this.sightDirection.length()
    this.sightRay.origin = from
    this.sightRay.dir = this.sightDirection.divideScalar(Math.max(distance, 1e-6))
    const hit = this.physics.castRay(this.sightRay, distance, true, undefined, STATIC_ONLY)
    return hit ? { piece: this.build.pieceOfCollider(hit.collider.handle) } : null
  }

  render(alpha: number, frameDt: number) {
    for (const character of this.characters) character.render(alpha, frameDt)
  }

  dispose() {
    for (const character of this.characters) character.dispose()
    this.build.dispose()
    this.world.dispose()
  }

  private updateCharacter(character: Character, dt: number) {
    const { command, motor } = character
    if (this.frozen) {
      command.forward = command.right = 0
      command.jump = command.fire = command.firePressed = command.crouch = false
    }
    motor.update(command, dt)
    if (motor.jumped) this.emit({ type: 'jump', character })
    const fall = character.fallDamage()
    if (fall > 0) this.hurt(character, fall, 'fall')
    if (motor.feet.y < CONFIG.world.killY) this.hurt(character, CONFIG.player.maxHealth, 'fall')
    if (character.alive && !character.building) this.updateArsenal(character, dt)
  }

  private updateArsenal(character: Character, dt: number) {
    const { arsenal, command, vitals } = character
    const trigger = { held: command.fire, pressed: command.firePressed, reload: command.reload }
    const event = arsenal.update(dt, trigger, vitals.shield >= CONFIG.player.maxShield)
    const { def } = arsenal
    if (event === 'shot' && def.kind === 'gun') {
      this.emit({ type: 'shot', shooter: character, item: def.id })
      this.combat.shoot(character, def)
      arsenal.addBloom()
    }
    else if (event === 'swing' && def.kind === 'melee') {
      this.emit({ type: 'swing', shooter: character })
      this.combat.swing(character, def)
    }
    else if (event === 'consumed' && def.kind === 'consumable') {
      vitals.addShield(def.shield)
      this.emit({ type: 'consumed', character })
    }
    else if (event === 'reload' || event === 'empty') this.emit({ type: event, character })
  }

  private updateStorm(dt: number) {
    this.stormElapsed += dt
    if (!this.storm || this.stormElapsed < STORM_TICK) return
    this.stormElapsed -= STORM_TICK
    for (const character of this.characters) {
      if (character.alive && this.isOutsideStorm(character)) this.hurt(character, this.storm.damagePerSecond * STORM_TICK, 'storm')
    }
  }

  /** Dégâts sans tireur : ils ignorent le bouclier. */
  private hurt(victim: Character, amount: number, cause: 'fall' | 'storm') {
    this.reportDamage(null, victim, victim.vitals.damage(amount, true), false, victim.eye(new THREE.Vector3()), cause)
  }

  private reportDamage(
    shooter: Character | null, victim: Character, result: DamageResult, head: boolean, point: THREE.Vector3, cause: ItemId | 'fall' | 'storm',
  ) {
    victim.avatar.hitFlash()
    if (result.killed) victim.die()
    this.emit({ type: 'characterHit', shooter, victim, result, head, point, cause })
  }

  private emit(event: ArenaEvent) {
    this.onEvent?.(event)
  }
}
