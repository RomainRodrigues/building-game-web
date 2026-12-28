import * as THREE from 'three/webgpu'
import { CONFIG } from '../config'
import type { OwnerId } from '../build/BuildSystem'
import type { PieceSpec } from '../build/BuildGrid'
import type { EditCode } from '../build/Edit'
import { liftHeightAfterPlacing, pushOut } from '../build/PieceSurface'
import type { DoorState } from '../build/PieceShapes'
import { ResourceBag } from '../build/materials'
import { Arsenal } from '../combat/Arsenal'
import { spreadOf } from '../combat/items'
import { Vitals } from '../combat/Vitals'
import type { RAPIER, RapierModule } from '../physics/rapier'
import { Avatar, type AvatarColors, type AvatarPose } from './Avatar'
import { Motor, type MoveCommand } from './Motor'

/**
 * Intentions d'un personnage pour UN tick. Le joueur et le bot produisent le même
 * format : c'est aussi ce qu'un client enverrait à un serveur en multijoueur.
 */
export interface CharacterCommand extends MoveCommand {
  /** Gâchette maintenue, et enfoncée à ce tick. */
  fire: boolean
  firePressed: boolean
  reload: boolean
}

export function idleCommand(): CharacterCommand {
  return {
    forward: 0, right: 0, jump: false, sprint: false, crouch: false, aim: false, yaw: 0, pitch: 0,
    fire: false, firePressed: false, reload: false,
  }
}

export interface CharacterOptions {
  readonly id: OwnerId
  readonly name: string
  readonly colors: AvatarColors
  /** Matériaux et munitions illimités. */
  readonly infinite: boolean
}

/** Petit jeu pour poser les pieds juste au-dessus d'une pièce fraîchement construite. */
const LIFT_CLEARANCE = 0.05
/** Hauteur libre à garder au-dessus de la tête sous une rampe : l'arrondi de la capsule la touche avant. */
const SLOPE_HEADROOM = 0.5
/** Jeu ajouté en écartant un personnage d'un mur. */
const PUSH_CLEARANCE = 0.04
const MOVING_SPEED = 1
const EYE_HEIGHT = 1.6
const CROUCH_EYE_HEIGHT = 1.05

/** Personnage complet : déplacement, vie, équipement, matériaux et avatar. */
export class Character {
  readonly id: OwnerId
  readonly name: string
  readonly motor: Motor
  readonly vitals = new Vitals()
  readonly arsenal: Arsenal
  readonly resources: ResourceBag
  readonly avatar: Avatar
  readonly spawn = new THREE.Vector3()
  /** Pieds interpolés, pour l'affichage. */
  readonly renderFeet = new THREE.Vector3()
  /** Viseur : la caméra pour le joueur, les yeux pour un bot. */
  readonly aimOrigin = new THREE.Vector3()
  readonly aimDirection = new THREE.Vector3(0, 0, -1)
  /** Plan de construction en main au lieu d'une arme. */
  building = false
  command: CharacterCommand = idleCommand()

  private readonly pose: AvatarPose = {
    yaw: 0, pitch: 0, speed: 0, moveAngle: 0, grounded: true, crouched: false, sliding: false, held: 'rifle',
  }

  constructor(scene: THREE.Scene, rapier: RapierModule, physics: RAPIER.World, options: CharacterOptions) {
    this.id = options.id
    this.name = options.name
    this.motor = new Motor(rapier, physics)
    this.arsenal = new Arsenal(options.infinite)
    this.resources = new ResourceBag(options.infinite)
    this.avatar = new Avatar(options.colors)
    scene.add(this.avatar.root)
  }

  get alive() {
    return this.vitals.alive
  }

  get feet() {
    return this.motor.feet
  }

  /** Demi-angle de dispersion de l'arme en main (rad), ou 0 sans arme à feu. */
  get spread() {
    const { def } = this.arsenal
    if (def.kind !== 'gun') return 0
    return spreadOf(def, this.arsenal.bloom, {
      aiming: this.command.aim,
      airborne: !this.motor.grounded,
      moving: this.motor.horizontalSpeed > MOVING_SPEED,
      crouched: this.motor.crouched,
    })
  }

  eye(out: THREE.Vector3) {
    const { x, y, z } = this.feet
    return out.set(x, y + (this.motor.crouched ? CROUCH_EYE_HEIGHT : EYE_HEIGHT), z)
  }

  /** Remet le personnage à neuf à son point d'apparition. */
  respawn(resources: number) {
    this.vitals.reset()
    this.arsenal.reset()
    this.resources.fill(resources)
    this.building = false
    this.motor.setEnabled(true)
    this.motor.teleport(this.spawn)
    this.avatar.setDead(false)
  }

  die() {
    this.motor.setEnabled(false)
    this.avatar.setDead(true)
  }

  /** Dégâts de la dernière chute, ou 0. */
  fallDamage() {
    const { safeFallSpeed, fallDamagePerSpeed } = CONFIG.player
    return Math.max(0, this.motor.landingSpeed - safeFallSpeed) * fallDamagePerSpeed
  }

  /** Dégage le personnage d'une pièce qui vient d'apparaître, ou de changer de forme, à travers lui. */
  makeRoomFor(piece: PieceSpec, edit: EditCode, door: DoorState) {
    const { feet, height } = this.motor
    const push = pushOut(piece, edit, door, feet, CONFIG.player.radius + PUSH_CLEARANCE, height)
    if (push) this.motor.push(push.x, push.z)
    const inside = liftHeightAfterPlacing(piece, edit, feet, height)
    // Trop peu de place pour tenir sous la pente : on passe dessus, si rien n'est au-dessus.
    const surface = inside ?? liftHeightAfterPlacing(piece, edit, feet, height + SLOPE_HEADROOM)
    if (surface === null) return
    const target = surface + LIFT_CLEARANCE
    if (inside !== null || this.motor.fitsAt(target)) this.motor.liftTo(target)
  }

  isHead(point: { readonly y: number }) {
    return point.y > this.feet.y + this.motor.height - CONFIG.player.headZone
  }

  render(alpha: number, frameDt: number) {
    this.motor.interpolate(alpha, this.renderFeet)
    this.avatar.root.position.copy(this.renderFeet)
    const { pose, motor, command } = this
    const { x, z } = motor.velocity
    pose.yaw = command.yaw
    pose.pitch = command.pitch
    pose.speed = this.alive ? motor.horizontalSpeed : 0
    pose.moveAngle = Math.atan2(-x, -z) - command.yaw
    pose.moveAngle = Math.atan2(Math.sin(pose.moveAngle), Math.cos(pose.moveAngle))
    pose.grounded = motor.grounded || !this.alive
    pose.crouched = motor.crouched
    pose.sliding = motor.sliding
    pose.held = this.building ? 'blueprint' : this.arsenal.slot.id
    this.avatar.update(pose, frameDt)
  }

  dispose() {
    this.avatar.dispose()
  }
}
