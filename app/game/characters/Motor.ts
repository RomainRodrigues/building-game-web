import * as THREE from 'three/webgpu'
import { CONFIG } from '../config'
import { CHARACTER_GROUPS, STATIC_ONLY, type RAPIER, type RapierModule } from '../physics/rapier'

/** Intentions de déplacement pour UN tick de simulation. */
export interface MoveCommand {
  /** -1..1 : reculer / avancer */
  forward: number
  /** -1..1 : gauche / droite */
  right: number
  jump: boolean
  sprint: boolean
  crouch: boolean
  /** Visée en cours : ralentit et interdit le sprint. */
  aim: boolean
  /** Orientation de la visée (radians). */
  yaw: number
  pitch: number
}

const P = CONFIG.player
/** Demi-hauteur du cylindre d'une capsule de hauteur `height`. */
const halfSegment = (height: number) => height / 2 - P.radius
/** Tolérances pour la compensation de pente. */
const SLOPE_EPSILON = 1e-3
const SLOPE_MIN_RATIO = 0.95
/**
 * Jeu laissé sous les pieds à l'apparition. Le character controller de Rapier
 * ne sait pas sortir d'une pénétration : un joueur posé pile au contact du sol
 * (à la marge `controllerOffset` près) peut s'enfoncer à travers.
 */
const SPAWN_CLEARANCE = 0.1
/** Espace libre exigé au-dessus de la tête pour se relever. */
const STAND_CLEARANCE = 0.05
/** Part de la vitesse verticale voulue sous laquelle on considère un plafond touché. */
const CEILING_RATIO = 0.5
/** Sans intention de bouger, on s'arrête net sous cette vitesse (m/s). */
const STOP_SPEED = 0.4
/** Sous ce déplacement horizontal (m), le sol sous les pieds est considéré plat. */
const FLAT_DRIFT = 1e-6
const UP = { x: 0, y: 1, z: 0 }

/**
 * Déplacement d'un personnage par le "kinematic character controller" de Rapier :
 * on calcule un déplacement voulu, Rapier le corrige (murs, pentes, marches).
 *
 * La position simulée avance par ticks ; `interpolate` donne la position affichée.
 */
export class Motor {
  readonly collider: RAPIER.Collider
  /** Pieds du personnage au tick courant. */
  readonly feet = new THREE.Vector3()
  readonly velocity = new THREE.Vector3()
  grounded = false
  crouched = false
  sliding = false
  /** Vitesse de chute au dernier atterrissage de ce tick (0 sinon). */
  landingSpeed = 0
  /** Le personnage vient de quitter le sol en sautant. */
  jumped = false

  private readonly body: RAPIER.RigidBody
  private readonly controller: RAPIER.KinematicCharacterController
  private readonly previous = new THREE.Vector3()
  private readonly wish = new THREE.Vector3()
  private readonly desired = { x: 0, y: 0, z: 0 }
  private readonly center = { x: 0, y: 0, z: 0 }
  private readonly headRay: RAPIER.Ray
  private airTime = 0
  private slideCooldown = 0
  private wasCrouching = false

  constructor(rapier: RapierModule, private readonly physics: RAPIER.World) {
    this.body = physics.createRigidBody(rapier.RigidBodyDesc.kinematicPositionBased())
    this.collider = physics.createCollider(
      rapier.ColliderDesc.capsule(halfSegment(P.height), P.radius).setCollisionGroups(CHARACTER_GROUPS),
      this.body,
    )
    this.headRay = new rapier.Ray({ x: 0, y: 0, z: 0 }, UP)

    this.controller = physics.createCharacterController(P.controllerOffset)
    this.controller.setUp(UP)
    this.controller.setMaxSlopeClimbAngle(THREE.MathUtils.degToRad(P.maxSlopeDeg))
    // Au-delà de cet angle seulement, on glisse : on reste immobile sur une rampe.
    this.controller.setMinSlopeSlideAngle(THREE.MathUtils.degToRad(P.minSlopeSlideDeg))
    this.controller.enableAutostep(P.autostepMaxHeight, P.autostepMinWidth, false)
    this.controller.enableSnapToGround(P.snapToGroundDistance)
  }

  get height() {
    return this.crouched ? P.crouchHeight : P.height
  }

  get horizontalSpeed() {
    return Math.hypot(this.velocity.x, this.velocity.z)
  }

  setEnabled(enabled: boolean) {
    this.collider.setEnabled(enabled)
  }

  teleport(feet: THREE.Vector3) {
    this.feet.set(feet.x, feet.y + SPAWN_CLEARANCE, feet.z)
    this.previous.copy(this.feet)
    this.velocity.set(0, 0, 0)
    this.sliding = false
    this.setCrouched(false)
    this.syncBody(true)
  }

  /** Avance la simulation d'un tick. */
  update(cmd: MoveCommand, dt: number) {
    this.previous.copy(this.feet)
    this.landingSpeed = 0
    this.jumped = false
    this.slideCooldown = Math.max(0, this.slideCooldown - dt)
    this.updateStance(cmd)
    this.computeWish(cmd)
    this.integrate(cmd, dt)
    this.move(dt)
    this.syncBody()
  }

  interpolate(alpha: number, out: THREE.Vector3) {
    return out.lerpVectors(this.previous, this.feet, alpha)
  }

  /** Place les pieds à `y` (sol ou rampe posé à travers le personnage). */
  liftTo(y: number) {
    this.feet.y = y
    this.previous.y = y
    this.velocity.y = Math.max(0, this.velocity.y)
    this.syncBody()
  }

  /** Décale horizontalement (mur posé à travers le personnage). */
  push(x: number, z: number) {
    this.feet.x += x
    this.feet.z += z
    this.syncBody()
  }

  private updateStance(cmd: MoveCommand) {
    const justCrouched = cmd.crouch && !this.wasCrouching
    this.wasCrouching = cmd.crouch
    const fast = this.horizontalSpeed > P.walkSpeed
    if (justCrouched && this.grounded && fast && this.slideCooldown <= 0) {
      this.sliding = true
      const boost = P.slideSpeed / this.horizontalSpeed
      this.velocity.x *= boost
      this.velocity.z *= boost
    }
    if (this.sliding && (!cmd.crouch || this.horizontalSpeed < P.slideEndSpeed)) {
      this.sliding = false
      this.slideCooldown = P.slideCooldown
    }
    if (cmd.crouch) this.setCrouched(true)
    else if (this.crouched && this.fitsAt(this.feet.y)) this.setCrouched(false)
  }

  /** Le personnage tiendrait-il debout avec les pieds à `y` ? */
  fitsAt(y: number) {
    this.headRay.origin = { x: this.feet.x, y: y + P.crouchHeight / 2, z: this.feet.z }
    const reach = P.height - P.crouchHeight / 2 + STAND_CLEARANCE
    return this.physics.castRay(this.headRay, reach, true, undefined, STATIC_ONLY) === null
  }

  private setCrouched(crouched: boolean) {
    if (this.crouched === crouched) return
    this.crouched = crouched
    this.collider.setHalfHeight(halfSegment(this.height))
    this.syncBody(true)
  }

  /** Vitesse horizontale voulue, relative à l'orientation de la visée. */
  private computeWish(cmd: MoveCommand) {
    const sin = Math.sin(cmd.yaw)
    const cos = Math.cos(cmd.yaw)
    this.wish.set(-sin * cmd.forward + cos * cmd.right, 0, -cos * cmd.forward - sin * cmd.right)
    if (this.wish.lengthSq() > 1) this.wish.normalize()
    let speed: number = P.walkSpeed
    if (this.crouched) speed = P.crouchSpeed
    else if (cmd.aim) speed *= P.aimSpeedFactor
    else if (cmd.sprint && cmd.forward > 0) speed = P.sprintSpeed
    this.wish.multiplyScalar(speed)
  }

  private integrate(cmd: MoveCommand, dt: number) {
    const { velocity, wish } = this
    if (this.sliding) {
      const speed = this.horizontalSpeed
      const slowed = Math.max(0, speed - P.slideDrag * dt) / Math.max(speed, SLOPE_EPSILON)
      velocity.x *= slowed
      velocity.z *= slowed
    }
    else {
      const k = Math.min(1, (this.grounded ? P.groundAcceleration : P.airAcceleration) * dt)
      velocity.x += (wish.x - velocity.x) * k
      velocity.z += (wish.z - velocity.z) * k
      if (this.grounded && wish.lengthSq() === 0 && this.horizontalSpeed < STOP_SPEED) velocity.x = velocity.z = 0
    }

    this.airTime = this.grounded ? 0 : this.airTime + dt
    if (cmd.jump && this.airTime <= P.coyoteTime && velocity.y <= 0) {
      velocity.y = P.jumpVelocity
      this.airTime = Infinity
      this.jumped = true
      this.sliding = false
    }
    else if (this.grounded) velocity.y = P.groundStickVelocity
    else velocity.y = Math.max(-P.maxFallSpeed, velocity.y + CONFIG.world.gravity * dt)
  }

  private move(dt: number) {
    const { desired, velocity } = this
    desired.x = velocity.x * dt
    desired.y = velocity.y * dt
    desired.z = velocity.z * dt

    this.compute()
    let move = this.controller.computedMovement()

    // En montée, Rapier projette le mouvement sur la pente et on perdrait de la vitesse
    // horizontale. On recalcule avec un déplacement agrandi pour garder la même vitesse
    // au sol qu'à plat (comme dans les jeux du genre).
    const wanted = Math.hypot(desired.x, desired.z)
    const got = Math.hypot(move.x, move.z)
    if (this.grounded && move.y > SLOPE_EPSILON && got > SLOPE_EPSILON && got < wanted * SLOPE_MIN_RATIO) {
      const k = Math.min(wanted / got, P.maxSlopeBoost)
      desired.x *= k
      desired.z *= k
      this.compute()
      move = this.controller.computedMovement()
    }

    const wasGrounded = this.grounded
    this.grounded = this.controller.computedGrounded()
    if (this.grounded && !wasGrounded) this.landingSpeed = Math.max(0, -velocity.y)
    // Plafond touché : on annule la vitesse verticale.
    if (velocity.y > 0 && move.y < desired.y * CEILING_RATIO) velocity.y = 0

    // À l'arrêt sur une pente, Rapier convertit l'appui au sol en lente descente : on l'ignore.
    const still = wasGrounded && this.grounded && wanted === 0 && velocity.y <= 0
    if (still && Math.hypot(move.x, move.z) > FLAT_DRIFT) return

    this.feet.y += move.y
    if (still) return
    this.feet.x += move.x
    this.feet.z += move.z
  }

  private compute() {
    this.controller.computeColliderMovement(this.collider, this.desired, undefined, CHARACTER_GROUPS)
  }

  private syncBody(immediate = false) {
    this.center.x = this.feet.x
    this.center.y = this.feet.y + this.height / 2
    this.center.z = this.feet.z
    // `setNext...` fait traverser l'espace au corps ; une téléportation est immédiate.
    if (immediate) this.body.setTranslation(this.center, true)
    this.body.setNextKinematicTranslation(this.center)
  }
}
