import * as THREE from 'three/webgpu'
import type { Arena } from '../Arena'
import {
  cellOf, DIR_VEC, floorSpec, levelOf, rampSpec, roofSpec, wallSpec, yawToDir, type Dir, type PieceSpec,
} from '../build/BuildGrid'
import { NO_EDIT, WALL_DOOR, WALL_WINDOW } from '../build/Edit'
import type { PieceView } from '../build/BuildSystem'
import type { MaterialType } from '../build/materials'
import type { Character } from '../characters/Character'
import type { ItemId } from '../combat/items'
import { CONFIG } from '../config'
import type { Difficulty } from '../match/modes'
import { createRandom } from '../utils/random'

interface Skill {
  /** Temps avant de tirer sur une cible qui vient d'apparaître (s). */
  readonly reaction: number
  /** Erreur de visée (rad) et vitesse de rotation (rad/s). */
  readonly aimError: number
  readonly turnSpeed: number
  /** Délai entre deux pièces posées (s). */
  readonly buildDelay: number
  /** Probabilité de se protéger quand il est touché ou visé. */
  readonly caution: number
  /** Délai entre deux éditions (s). */
  readonly editDelay: number
  readonly headshots: number
  /** Protège ses rampes avec un mur. */
  readonly wallsRamps: boolean
}

const SKILLS: Readonly<Record<Difficulty, Skill>> = {
  easy: { reaction: 0.8, aimError: 0.12, turnSpeed: 3.2, buildDelay: 0.45, caution: 0.35, editDelay: 1.6, headshots: 0, wallsRamps: false },
  normal: { reaction: 0.45, aimError: 0.07, turnSpeed: 5.5, buildDelay: 0.22, caution: 0.65, editDelay: 0.9, headshots: 0.15, wallsRamps: true },
  hard: { reaction: 0.25, aimError: 0.04, turnSpeed: 9, buildDelay: 0.11, caution: 0.9, editDelay: 0.5, headshots: 0.35, wallsRamps: true },
}

const BOT_SEED = 9001
const CHEST_HEIGHT = 1.15
const HEAD_HEIGHT = 1.62
/** Distances de choix d'arme et de combat (m). */
const SHOTGUN_RANGE = 8
const SMG_RANGE = 17
const SNIPER_RANGE = 45
const PREFERRED_DISTANCE = 5.5
/** Différence de hauteur à partir de laquelle il construit pour monter. */
const CLIMB_HEIGHT = 2.2
const CLIMB_MAX_DISTANCE = 32
/** Dégâts récents qui déclenchent une protection complète. */
const PANIC_DAMAGE = 55
const DAMAGE_MEMORY = 2
const LOW_SHIELD = 50
/** Distance à laquelle il tire dans une construction adverse pour l'ouvrir. */
const BREACH_RANGE = 14
const AIM_TOLERANCE = 0.09
const STUCK_SPEED = 0.8
const STUCK_TIME = 0.35
const STORM_MARGIN = 3
const BOX_COOLDOWN = 9
/** Il se couvre quand le viseur adverse passe à moins de cet angle de lui (rad). */
const THREAT_ANGLE = 0.07
/** Un vide plus profond que ceci l'arrête, sauf si la cible est nettement plus bas (m). */
const DANGEROUS_DROP = 3
const LEDGE_LOOKAHEAD = 1.1
const ALL_DIRS: readonly Dir[] = [0, 1, 2, 3]

/**
 * Adversaire artificiel. Il joue avec les mêmes règles que le joueur : il produit une
 * `CharacterCommand` et construit par `Arena.buildFor`, qui lui fait payer ses pièces.
 *
 * Chaque tick : percevoir (vue dégagée ?), choisir un but (se soigner, se protéger,
 * monter, avancer), puis en déduire visée, déplacement, tir et constructions.
 */
export class Bot {
  private readonly skill: Skill
  private readonly rng = createRandom(BOT_SEED)
  private readonly eye = new THREE.Vector3()
  private readonly aimAt = new THREE.Vector3()
  private readonly move = new THREE.Vector2()
  private readonly lastFeet = new THREE.Vector3()
  private readonly queue: PieceSpec[] = []
  private readonly ahead = new THREE.Vector3()
  private readonly below = new THREE.Vector3()

  private yaw = 0
  private pitch = 0
  private visibleFor = 0
  private hiddenFor = 0
  private buildTimer = 0
  private editTimer = 0
  private boxTimer = 0
  private guardTimer = 0
  private strafe = 1
  private strafeTimer = 0
  private stuckFor = 0
  private recentDamage = 0
  private noiseTimer = 0
  private noiseYaw = 0
  private noisePitch = 0
  private aimsHead = false
  private healing = false
  private triggerReleased = false

  constructor(
    private readonly self: Character,
    private readonly target: Character,
    private readonly arena: Arena,
    difficulty: Difficulty,
  ) {
    this.skill = SKILLS[difficulty]
  }

  /** À appeler au début de chaque manche. */
  reset() {
    this.queue.length = 0
    this.visibleFor = this.hiddenFor = this.recentDamage = this.stuckFor = 0
    this.boxTimer = this.guardTimer = this.buildTimer = 0
    this.editTimer = this.skill.editDelay
    this.healing = false
    this.lastFeet.copy(this.self.feet)
    const { feet } = this.self
    this.yaw = Math.atan2(-(this.target.feet.x - feet.x), -(this.target.feet.z - feet.z))
    this.pitch = 0
  }

  /** Le bot vient d'être touché. */
  onDamaged(amount: number) {
    this.recentDamage += amount
    if (this.guardTimer <= 0 && this.rng.next() < this.skill.caution) this.guard()
    if (this.recentDamage > PANIC_DAMAGE && this.boxTimer <= 0) this.boxUp()
  }

  update(dt: number) {
    const { self, target, skill } = this
    if (!self.alive) return
    this.tickTimers(dt)

    const dx = target.feet.x - self.feet.x
    const dz = target.feet.z - self.feet.z
    const dy = target.feet.y - self.feet.y
    const distance = Math.hypot(dx, dz)

    // Perception.
    self.eye(this.eye)
    this.aimAt.set(target.feet.x, target.feet.y + (this.aimsHead ? HEAD_HEIGHT : CHEST_HEIGHT) * (target.motor.height / CONFIG.player.height), target.feet.z)
    const obstacle = target.alive ? this.arena.obstacleBetween(this.eye, this.aimAt) : { piece: null }
    const visible = obstacle === null
    this.visibleFor = visible ? this.visibleFor + dt : 0
    this.hiddenFor = visible ? 0 : this.hiddenFor + dt
    const blocking = obstacle?.piece ?? null
    const ownWall = blocking?.owner === self.id ? blocking : null

    // Décisions.
    this.updateHealing(visible)
    this.turnTowards(this.aimAt, dt)
    this.chooseWeapon(distance, blocking !== null && ownWall === null)
    this.steer(dx, dz, distance, dt)
    const climbing = target.alive && !this.healing && dy > CLIMB_HEIGHT && distance < CLIMB_MAX_DISTANCE && this.climb(dx, dz)
    if (ownWall && !this.healing) this.openWall(ownWall, distance)
    else if (blocking?.door?.state === 'closed' && !this.healing) this.openEnemyDoor(blocking)
    if (visible && this.guardTimer <= 0 && this.isThreatened()) this.reactToThreat()
    if (climbing === false && dy > -DANGEROUS_DROP) this.avoidLedge()

    // Commande.
    const { command } = self
    this.applyMove(climbing)
    command.yaw = this.yaw
    command.pitch = this.pitch
    command.jump = this.stuckFor > STUCK_TIME || (visible && distance < SHOTGUN_RANGE && this.rng.next() < dt * 0.8)
    command.sprint = distance > SMG_RANGE
    command.crouch = false
    command.aim = visible && distance > SMG_RANGE && !climbing
    command.reload = !visible && this.hiddenFor > 1 && this.needsReload()
    const breach = blocking !== null && !ownWall && distance < BREACH_RANGE
    this.pullTrigger((visible && this.visibleFor > skill.reaction) || breach)

    self.aimOrigin.copy(this.eye)
    const cos = Math.cos(this.pitch)
    self.aimDirection.set(-Math.sin(this.yaw) * cos, Math.sin(this.pitch), -Math.cos(this.yaw) * cos)

    this.buildQueued()
    self.building = this.queue.length > 0 && !this.healing
    this.detectStuck(dt)
  }

  private tickTimers(dt: number) {
    this.buildTimer -= dt
    this.editTimer -= dt
    this.boxTimer -= dt
    this.guardTimer -= dt
    this.strafeTimer -= dt
    this.noiseTimer -= dt
    this.recentDamage = Math.max(0, this.recentDamage - (PANIC_DAMAGE / DAMAGE_MEMORY) * dt)
    if (this.strafeTimer <= 0) {
      this.strafeTimer = this.rng.range(0.5, 1.5)
      this.strafe = this.rng.next() < 0.5 ? -1 : 1
    }
    if (this.noiseTimer <= 0) {
      this.noiseTimer = this.rng.range(0.15, 0.45)
      this.noiseYaw = this.rng.range(-1, 1) * this.skill.aimError
      this.noisePitch = this.rng.range(-1, 1) * this.skill.aimError * 0.7
      this.aimsHead = this.rng.next() < this.skill.headshots
    }
  }

  // ------------------------------------------------------------------ visée

  private turnTowards(point: THREE.Vector3, dt: number) {
    const dx = point.x - this.eye.x
    const dz = point.z - this.eye.z
    const yaw = Math.atan2(-dx, -dz) + this.noiseYaw
    const pitch = Math.atan2(point.y - this.eye.y, Math.hypot(dx, dz)) + this.noisePitch
    const step = this.skill.turnSpeed * dt
    const delta = Math.atan2(Math.sin(yaw - this.yaw), Math.cos(yaw - this.yaw))
    this.yaw += clamp(delta, step)
    this.pitch += clamp(pitch - this.pitch, step)
  }

  private isOnTarget() {
    const yaw = Math.atan2(-(this.aimAt.x - this.eye.x), -(this.aimAt.z - this.eye.z))
    return Math.abs(Math.atan2(Math.sin(yaw - this.yaw), Math.cos(yaw - this.yaw))) < AIM_TOLERANCE + this.skill.aimError
  }

  private pullTrigger(wantsShot: boolean) {
    const { command, arsenal } = this.self
    const { def } = arsenal
    if (this.healing) {
      command.fire = def.kind === 'consumable'
      command.firePressed = false
      return
    }
    const shoot = wantsShot && this.isOnTarget() && this.target.alive && this.queue.length === 0
    command.fire = shoot
    // Une arme semi-automatique a besoin d'un nouvel appui à chaque tir.
    command.firePressed = shoot && (this.triggerReleased || (def.kind === 'gun' && def.automatic))
    this.triggerReleased = !command.firePressed
  }

  private chooseWeapon(distance: number, breaching: boolean) {
    const { arsenal } = this.self
    if (this.healing) {
      arsenal.selectItem('shield')
      return
    }
    if (arsenal.reloading && distance > SHOTGUN_RANGE) return
    const wanted: ItemId[] = breaching
      ? ['smg', 'rifle', 'pickaxe']
      : distance < SHOTGUN_RANGE
        ? ['shotgun', 'smg', 'rifle', 'pickaxe']
        : distance < SMG_RANGE
          ? ['smg', 'rifle', 'shotgun', 'pickaxe']
          : distance > SNIPER_RANGE && this.skill.headshots > 0.2 ? ['sniper', 'rifle', 'smg', 'pickaxe'] : ['rifle', 'smg', 'pickaxe']
    // Première arme de la liste encore chargée, sinon la première qui peut l'être.
    const usable = (min: (slot: { ammo: number, reserve: number }) => boolean) =>
      wanted.find((id) => id === 'pickaxe' || arsenal.slots.some((slot) => slot.id === id && min(slot)))
    const best = usable((slot) => slot.ammo > 0)
    arsenal.selectItem((best === 'pickaxe' ? usable((slot) => slot.reserve > 0) : best) ?? 'pickaxe')
  }

  private needsReload() {
    const { def, slot } = this.self.arsenal
    return def.kind === 'gun' && slot.ammo < def.magazine * 0.6
  }

  private updateHealing(visible: boolean) {
    const { vitals, arsenal } = this.self
    const potions = arsenal.slots.find((slot) => slot.id === 'shield')?.ammo ?? 0
    if (this.healing) {
      if (visible || potions === 0 || vitals.shield >= CONFIG.player.maxShield) this.healing = false
    }
    else if (potions > 0 && vitals.shield < LOW_SHIELD && this.hiddenFor > 0.4) this.healing = true
  }

  // ----------------------------------------------------------- déplacement

  private steer(dx: number, dz: number, distance: number, dt: number) {
    const { storm } = this.arena
    const { feet } = this.self
    const fromCenter = Math.hypot(feet.x, feet.z)
    this.move.set(0, 0)
    if (this.healing) return
    if (storm && fromCenter > storm.radius - STORM_MARGIN) {
      this.move.set(-feet.x, -feet.z).divideScalar(Math.max(1, fromCenter))
      return
    }
    if (distance < 1e-3) return
    const nx = dx / distance
    const nz = dz / distance
    const approach = distance > PREFERRED_DISTANCE ? 1 : distance < PREFERRED_DISTANCE * 0.6 ? -0.6 : 0
    const lateral = this.visibleFor > 0 ? this.strafe * (distance > SMG_RANGE ? 0.5 : 1) : 0
    this.move.set(nx * approach - nz * lateral, nz * approach + nx * lateral)
    // Coincé depuis longtemps contre un décor : on le contourne.
    if (this.stuckFor > STUCK_TIME * 2) this.move.set(-nz * this.strafe, nx * this.strafe)
    if (this.stuckFor > STUCK_TIME * 6) this.stuckFor = -dt
  }

  /** Convertit la direction voulue (monde) en commande relative au regard. */
  private applyMove(climbing: Dir | false) {
    const { command } = this.self
    if (climbing !== false) this.move.set(...DIR_VEC[climbing])
    const length = Math.max(1, this.move.length())
    const x = this.move.x / length
    const z = this.move.y / length
    const sin = Math.sin(this.yaw)
    const cos = Math.cos(this.yaw)
    command.forward = -sin * x - cos * z
    command.right = cos * x - sin * z
  }

  private detectStuck(dt: number) {
    const { feet, command } = this.self
    const moved = Math.hypot(feet.x - this.lastFeet.x, feet.z - this.lastFeet.z) / dt
    this.lastFeet.copy(feet)
    const wants = Math.hypot(command.forward, command.right) > 0.5
    this.stuckFor = wants && moved < STUCK_SPEED ? this.stuckFor + dt : Math.min(this.stuckFor, 0)
    if (this.stuckFor < 0) this.stuckFor = Math.min(0, this.stuckFor + dt)
  }

  // ---------------------------------------------------------- construction

  /** Direction de grille vers la cible. */
  private dirTo(dx: number, dz: number) {
    return yawToDir(Math.atan2(-dx, -dz))
  }

  /** Monte vers la cible en enchaînant des rampes. Renvoie la direction suivie. */
  private climb(dx: number, dz: number): Dir | false {
    if (!this.self.resources.firstAffordable('wood')) return false
    const { feet } = this.self
    const [cx, cz] = cellOf(feet.x, feet.z)
    const level = levelOf(feet.y)
    const current = this.arena.build.getPiece(rampSpec(cx, level, cz, 0).key)
    const onRamp = current?.spec.type === 'ramp'
    const dir = onRamp ? current.spec.dir : this.dirTo(dx, dz)
    const [fx, fz] = DIR_VEC[dir]
    if (this.queue.length === 0) {
      const next = rampSpec(cx + fx, onRamp ? level + 1 : level, cz + fz, dir)
      if (this.arena.build.canPlace(next)) {
        this.queue.push(next)
        if (this.skill.wallsRamps) this.queue.unshift(wallSpec(cx + fx, next.level, cz + fz, dir))
      }
    }
    return dir
  }

  /**
   * Au bord du vide, prolonge le sol devant lui et attend qu'il soit posé. Sans
   * matériaux, il s'arrête simplement au bord.
   */
  private avoidLedge() {
    const { feet, motor, resources } = this.self
    const length = this.move.length()
    if (feet.y < DANGEROUS_DROP || !motor.grounded || length < 1e-3) return
    this.ahead.set(feet.x, feet.y + 0.5, feet.z)
    this.ahead.x += (this.move.x / length) * LEDGE_LOOKAHEAD
    this.ahead.z += (this.move.y / length) * LEDGE_LOOKAHEAD
    this.below.copy(this.ahead)
    this.below.y -= DANGEROUS_DROP
    if (this.arena.obstacleBetween(this.ahead, this.below)) return
    this.move.set(0, 0)
    if (this.queue.length > 0 || !resources.firstAffordable('wood')) return
    const [cx, cz] = cellOf(this.ahead.x, this.ahead.z)
    this.queue.push(floorSpec(cx, Math.round(feet.y / CONFIG.build.height), cz))
  }

  /** Le viseur adverse est-il sur lui ? */
  private isThreatened() {
    if (this.target.building) return false
    this.ahead.subVectors(this.eye, this.target.aimOrigin)
    return this.ahead.angleTo(this.target.aimDirection) < THREAT_ANGLE
  }

  private reactToThreat() {
    if (this.rng.next() < this.skill.caution) this.guard()
    // Sinon il assume l'échange, le temps d'une prochaine occasion.
    else this.guardTimer = this.rng.range(1, 2.5)
  }

  /** Mur entre soi et la cible. */
  private guard() {
    const { feet } = this.self
    const [cx, cz] = cellOf(feet.x, feet.z)
    const dir = this.dirTo(this.target.feet.x - feet.x, this.target.feet.z - feet.z)
    this.queue.unshift(wallSpec(cx, levelOf(feet.y), cz, dir))
    this.guardTimer = this.rng.range(1.5, 3.5)
    this.editTimer = this.skill.editDelay
  }

  /** S'enferme : quatre murs, un sol en hauteur, un toit. */
  private boxUp() {
    const { feet } = this.self
    const [cx, cz] = cellOf(feet.x, feet.z)
    const level = levelOf(feet.y)
    const facing = this.dirTo(this.target.feet.x - feet.x, this.target.feet.z - feet.z)
    const dirs = [...ALL_DIRS].sort((a, b) => Number(b === facing) - Number(a === facing))
    this.queue.length = 0
    for (const dir of dirs) this.queue.push(wallSpec(cx, level, cz, dir))
    if (level > 0) this.queue.push(floorSpec(cx, level, cz))
    this.queue.push(roofSpec(cx, level + 1, cz))
    this.boxTimer = BOX_COOLDOWN
    this.editTimer = this.skill.editDelay * 2
    this.recentDamage = 0
  }

  /** Ouvre son propre mur pour tirer (de loin) ou pour sortir (de près ou bloqué). */
  private openWall(piece: PieceView, distance: number) {
    if (this.editTimer > 0 || piece.spec.type !== 'wall') return
    this.editTimer = this.skill.editDelay
    // Une porte déjà en place : il suffit de l'ouvrir.
    if (piece.door?.state === 'closed' && this.arena.useDoor(this.self, piece.spec.key)) return
    const wanted = this.stuckFor > STUCK_TIME || distance < SMG_RANGE ? WALL_DOOR : WALL_WINDOW
    if (piece.edit === NO_EDIT || piece.edit === WALL_WINDOW) {
      this.arena.editPiece(piece.spec.key, wanted)
      if (wanted === WALL_DOOR) this.arena.useDoor(this.self, piece.spec.key)
    }
    else if (this.stuckFor > STUCK_TIME) this.arena.build.destroy(piece.spec.key)
  }

  /** La porte adverse lui cache sa cible : il l'ouvre s'il est assez près. */
  private openEnemyDoor(piece: PieceView) {
    const { feet } = this.self
    const near = Math.hypot(piece.spec.x - feet.x, piece.spec.z - feet.z) < CONFIG.build.doorReach
    if (this.editTimer > 0 || !near || !this.arena.useDoor(this.self, piece.spec.key)) return
    this.editTimer = this.skill.editDelay
  }

  private buildQueued() {
    if (this.buildTimer > 0) return
    const { resources } = this.self
    const material: MaterialType = resources.amounts.wood > 0 ? 'wood' : 'stone'
    // On saute les pièces déjà posées ou devenues impossibles.
    while (this.queue.length > 0) {
      if (!this.arena.buildFor(this.self, this.queue.shift()!, material)) continue
      this.buildTimer = this.skill.buildDelay
      return
    }
  }
}

function clamp(value: number, limit: number) {
  return Math.min(limit, Math.max(-limit, value))
}
