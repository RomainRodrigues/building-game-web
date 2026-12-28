import * as THREE from 'three/webgpu'
import { createItemModels, type HeldModel, type ItemModel } from './itemModels'

export interface AvatarColors {
  readonly suit: string
  readonly accent: string
  readonly hair: string
}

/** Tout ce que l'animation a besoin de savoir, à chaque frame. */
export interface AvatarPose {
  yaw: number
  pitch: number
  /** Vitesse horizontale (m/s) et sa direction dans le repère du personnage (0 = devant). */
  speed: number
  moveAngle: number
  grounded: boolean
  crouched: boolean
  sliding: boolean
  held: HeldModel
}

const SKIN = '#f0bf98'
const DARK = '#232b3b'
const BOOTS = '#4a5876'

const HIP_HEIGHT = 0.92
const THIGH = 0.44
const SHIN = 0.42
const SHOULDER = new THREE.Vector3(0.27, 0.5, 0)
const ARM = 0.31
/** Position de la main droite dans le repère du torse, arme en main. */
const HAND_REST = new THREE.Vector3(0.2, 0.36, -0.3)
/** Hauteur de l'axe de visée (épaules) au-dessus des hanches. */
const AIM_PIVOT = 0.46

const CROUCH_DROP = 0.42
const STRIDE_RATE = 1.75
const MAX_STRIDE = 0.95
const BLEND_RATE = 14
const RECOIL_RECOVERY = 12
const SWING_DURATION = 0.34
const HIT_FLASH_DURATION = 0.12
const DEATH_DURATION = 0.45

/**
 * Personnage animé par le code : deux os par membre, mains posées sur l'arme.
 * L'origine du groupe est aux pieds ; l'avatar regarde vers -Z.
 */
export class Avatar {
  readonly root = new THREE.Group()
  private readonly body = new THREE.Group()
  private readonly hips = new THREE.Group()
  private readonly torso = new THREE.Group()
  private readonly head = new THREE.Group()
  private readonly hand = new THREE.Group()
  private readonly legs: { thigh: THREE.Group, shin: THREE.Group }[] = []
  private readonly arms: { upper: THREE.Mesh, fore: THREE.Mesh, side: number }[] = []
  private readonly models: ReturnType<typeof createItemModels>
  private readonly resources: { dispose(): void }[] = []
  private readonly suit: THREE.MeshStandardMaterial
  private held: HeldModel | null = null

  private phase = 0
  private crouch = 0
  private stride = 0
  private airborne = 0
  private hipYaw = 0
  private recoil = 0
  private swing = 1
  private flash = 0
  private death = 0

  private readonly shoulder = new THREE.Vector3()
  private readonly target = new THREE.Vector3()
  private readonly elbow = new THREE.Vector3()
  private readonly axis = new THREE.Vector3()
  private readonly pole = new THREE.Vector3()

  constructor(colors: AvatarColors) {
    this.root.name = 'avatar'
    this.models = createItemModels()
    this.suit = this.material(colors.suit)
    const accent = this.material(colors.accent)
    const dark = this.material(DARK)
    const skin = this.material(SKIN)
    const boots = this.material(BOOTS)
    const hair = this.material(colors.hair)

    this.root.add(this.body)
    this.body.add(this.hips, this.torso)
    this.hips.add(this.mesh(new THREE.BoxGeometry(0.38, 0.2, 0.24), dark, 0, 0, 0))
    this.hips.add(this.mesh(new THREE.BoxGeometry(0.4, 0.07, 0.26), accent, 0, 0.07, 0))
    for (const side of [-1, 1]) this.legs.push(this.createLeg(side, dark, boots))

    this.torso.add(
      this.mesh(new THREE.CapsuleGeometry(0.2, 0.26, 6, 14), this.suit, 0, 0.3, 0, 1.12, 1, 0.82),
      this.mesh(new THREE.BoxGeometry(0.4, 0.28, 0.1), accent, 0, 0.36, -0.13),
      this.mesh(new THREE.BoxGeometry(0.34, 0.42, 0.18), dark, 0, 0.32, 0.23),
      this.mesh(new THREE.BoxGeometry(0.24, 0.12, 0.06), accent, 0, 0.38, 0.34),
      this.head,
      this.hand,
    )
    for (const side of [-1, 1]) {
      this.torso.add(this.mesh(new THREE.SphereGeometry(0.1, 12, 10), this.suit, side * SHOULDER.x, SHOULDER.y + 0.02, 0))
      this.arms.push(this.createArm(side, skin))
    }

    this.head.position.y = 0.62
    this.head.add(
      this.mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.12, 10), skin, 0, 0, 0),
      this.mesh(new THREE.SphereGeometry(0.175, 18, 14), skin, 0, 0.18, 0, 0.95, 1.1, 1),
      this.mesh(new THREE.SphereGeometry(0.19, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.52), hair, 0, 0.21, 0.015, 1, 1.05, 1.05),
      this.mesh(new THREE.BoxGeometry(0.3, 0.075, 0.1), dark, 0, 0.21, -0.14),
      this.mesh(new THREE.BoxGeometry(0.25, 0.035, 0.02), accent, 0, 0.215, -0.195),
    )
    for (const model of Object.values(this.models.models)) {
      model.object.visible = false
      this.hand.add(model.object)
    }
  }

  /** Recul de l'arme (tir). */
  kick(strength: number) {
    this.recoil = Math.min(1, this.recoil + strength)
  }

  /** Lance un coup de pioche. */
  startSwing() {
    this.swing = 0
  }

  hitFlash() {
    this.flash = HIT_FLASH_DURATION
  }

  setDead(dead: boolean) {
    if (!dead) this.death = 0
    else if (this.death === 0) this.death = Number.EPSILON
  }

  /** Position du bout du canon dans le monde. */
  muzzle(out: THREE.Vector3) {
    const model = this.currentModel()
    this.root.updateMatrixWorld()
    return model.object.localToWorld(out.copy(model.muzzle))
  }

  update(pose: AvatarPose, dt: number) {
    this.setHeld(pose.held)
    const blend = Math.min(1, dt * BLEND_RATE)
    this.crouch += (Number(pose.crouched || pose.sliding) - this.crouch) * blend
    this.airborne += (Number(!pose.grounded) - this.airborne) * blend
    const stride = pose.sliding ? 0 : Math.min(MAX_STRIDE, pose.speed * 0.13)
    this.stride += (stride - this.stride) * blend
    this.phase += pose.speed * STRIDE_RATE * dt
    this.recoil = Math.max(0, this.recoil - this.recoil * RECOIL_RECOVERY * dt)
    this.swing = Math.min(1, this.swing + dt / SWING_DURATION)

    this.updateFlash(dt)
    this.root.rotation.set(0, pose.yaw, 0)
    this.poseLegs(pose, blend)
    this.poseTorso(pose)
    this.poseArms()
    this.poseDeath(dt)
  }

  dispose() {
    for (const resource of this.resources) resource.dispose()
    this.models.dispose()
  }

  private updateFlash(dt: number) {
    this.flash = Math.max(0, this.flash - dt)
    this.suit.emissive.setScalar(this.flash > 0 ? 0.7 : 0)
  }

  private poseLegs(pose: AvatarPose, blend: number) {
    // Le bassin suit la course ; en reculant, il reste face au regard et la foulée s'inverse.
    const backward = Math.abs(pose.moveAngle) > Math.PI / 2 + 0.1
    const wanted = pose.speed < 0.5
      ? 0
      : backward ? Math.atan2(Math.sin(pose.moveAngle - Math.PI), Math.cos(pose.moveAngle - Math.PI)) : pose.moveAngle
    this.hipYaw += (wanted - this.hipYaw) * blend
    const direction = backward ? -1 : 1

    const drop = this.crouch * CROUCH_DROP
    const bounce = Math.abs(Math.sin(this.phase)) * 0.06 * this.stride
    this.body.position.y = -drop + bounce
    this.hips.position.y = HIP_HEIGHT
    this.hips.rotation.y = this.hipYaw
    const bend = Math.acos(Math.min(1, (THIGH + SHIN - drop) / (THIGH + SHIN)))

    this.legs.forEach(({ thigh, shin }, i) => {
      const cycle = this.phase + i * Math.PI
      const run = Math.sin(cycle) * this.stride
      const lift = Math.max(0, Math.cos(cycle)) * this.stride * 1.3
      const jump = this.airborne * (i === 0 ? 0.9 : 0.25)
      const slide = pose.sliding ? (i === 0 ? 0.75 : 0.1) : 0
      // Rotation positive autour de X : la jambe part vers l'avant (-Z).
      thigh.rotation.x = run * direction + bend + jump + slide
      shin.rotation.x = -(lift + bend * 2 + jump * 1.4) + slide * 0.6
    })
  }

  private poseTorso(pose: AvatarPose) {
    this.torso.position.y = HIP_HEIGHT + 0.06
    const lean = this.stride * 0.16 * Math.cos(pose.moveAngle)
    this.torso.rotation.set(-lean - this.crouch * 0.18 + pose.pitch * 0.35, Math.sin(this.phase) * 0.06 * this.stride, 0)
    this.head.rotation.x = pose.pitch * 0.5 + lean + this.crouch * 0.15

    // La main tourne autour de l'axe des épaules pour suivre la visée.
    const aim = pose.pitch * 0.65 + lean + this.crouch * 0.18
    const y = HAND_REST.y - AIM_PIVOT
    this.hand.position.set(
      HAND_REST.x,
      AIM_PIVOT + y * Math.cos(aim) - HAND_REST.z * Math.sin(aim),
      y * Math.sin(aim) + HAND_REST.z * Math.cos(aim) + this.recoil * 0.12,
    )
    this.hand.rotation.set(aim + this.recoil * 0.25, 0, 0)

    if (pose.held === 'pickaxe') {
      // Armé vers le haut, puis abattu devant soi.
      const swing = Math.sin(Math.min(1, this.swing) * Math.PI)
      this.hand.rotation.x += 0.75 - swing * 1.7
      this.hand.position.z -= swing * 0.16
      this.hand.position.y += 0.08 - swing * 0.12
    }
  }

  private poseArms() {
    const model = this.currentModel()
    this.hand.updateMatrix()
    for (const arm of this.arms) {
      this.shoulder.copy(SHOULDER)
      this.shoulder.x *= arm.side
      if (arm.side > 0) this.target.copy(this.hand.position)
      else this.target.copy(model.leftGrip).applyMatrix4(this.hand.matrix)
      this.solveElbow(arm.side)
      stretch(arm.upper, this.shoulder, this.elbow)
      stretch(arm.fore, this.elbow, this.target)
    }
  }

  /** Coude d'un bras à deux os de même longueur, plié vers le bas et l'extérieur. */
  private solveElbow(side: number) {
    this.axis.subVectors(this.target, this.shoulder)
    const reach = Math.min(this.axis.length(), ARM * 1.98)
    this.axis.normalize()
    this.target.copy(this.shoulder).addScaledVector(this.axis, reach)
    this.pole.set(side * 0.7, -1, 0.2)
    this.pole.addScaledVector(this.axis, -this.pole.dot(this.axis)).normalize()
    const height = Math.sqrt(Math.max(0, ARM * ARM - (reach * reach) / 4))
    this.elbow.copy(this.shoulder).addScaledVector(this.axis, reach / 2).addScaledVector(this.pole, height)
  }

  private poseDeath(dt: number) {
    if (this.death > 0) this.death = Math.min(1, this.death + dt / DEATH_DURATION)
    this.body.rotation.x = this.death * (Math.PI / 2)
    if (this.death > 0) this.body.position.y += this.death * 0.15
  }

  private currentModel(): ItemModel {
    return this.models.models[this.held ?? 'rifle']
  }

  private setHeld(held: HeldModel) {
    if (held === this.held) return
    this.currentModel().object.visible = false
    this.held = held
    this.currentModel().object.visible = true
  }

  private createLeg(side: number, cloth: THREE.Material, boot: THREE.Material) {
    const thigh = new THREE.Group()
    thigh.position.set(side * 0.115, -0.04, 0)
    const shin = new THREE.Group()
    shin.position.y = -THIGH
    thigh.add(this.mesh(new THREE.CapsuleGeometry(0.095, THIGH - 0.14, 4, 10), cloth, 0, -THIGH / 2, 0), shin)
    shin.add(
      this.mesh(new THREE.CapsuleGeometry(0.075, SHIN - 0.16, 4, 10), cloth, 0, -SHIN / 2 + 0.03, 0),
      this.mesh(new THREE.BoxGeometry(0.15, 0.13, 0.28), boot, 0, -SHIN + 0.04, -0.045),
    )
    this.hips.add(thigh)
    return { thigh, shin }
  }

  private createArm(side: number, skin: THREE.Material) {
    // Cylindres de longueur 1, étirés entre deux articulations par `stretch`.
    const upper = this.mesh(new THREE.CylinderGeometry(0.066, 0.076, 1, 10), this.suit, 0, 0, 0)
    const fore = this.mesh(new THREE.CylinderGeometry(0.052, 0.064, 1, 10), skin, 0, 0, 0)
    this.torso.add(upper, fore)
    return { upper, fore, side }
  }

  private material(color: string) {
    const material = new THREE.MeshStandardMaterial({ color, roughness: 0.7 })
    this.resources.push(material)
    return material
  }

  private mesh(geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1) {
    this.resources.push(geometry)
    const mesh = new THREE.Mesh(geometry, material)
    mesh.position.set(x, y, z)
    mesh.scale.set(sx, sy, sz)
    mesh.castShadow = true
    return mesh
  }
}

const UP = new THREE.Vector3(0, 1, 0)
const direction = new THREE.Vector3()

/** Place un cylindre unitaire entre deux points. */
function stretch(mesh: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3) {
  direction.subVectors(to, from)
  const length = direction.length()
  mesh.position.copy(from).addScaledVector(direction, 0.5)
  mesh.scale.y = length
  mesh.quaternion.setFromUnitVectors(UP, direction.divideScalar(length))
}
