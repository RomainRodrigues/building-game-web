import * as THREE from 'three/webgpu'
import { CONFIG } from '../config'
import { STATIC_ONLY, type RAPIER, type RapierModule } from '../physics/rapier'

const C = CONFIG.camera

export interface CameraView {
  /** Zoom de visée : 1 = champ de vision normal. */
  readonly zoom: number
  readonly aiming: boolean
  readonly crouched: boolean
}

/**
 * Caméra 3e personne "par-dessus l'épaule".
 *
 * Position = pieds du joueur + hauteur du pivot + décalage d'épaule, puis
 * recul dans l'axe de visée. Deux lancers de rayon empêchent de voir à
 * travers les murs : tête -> épaule, puis épaule -> caméra.
 */
export class ThirdPersonCamera {
  readonly camera: THREE.PerspectiveCamera
  yaw = 0
  pitch: number = C.initialPitch
  fov: number = C.fov

  private readonly head = new THREE.Vector3()
  private readonly pivot = new THREE.Vector3()
  private readonly back = new THREE.Vector3()
  private readonly right = new THREE.Vector3()
  private readonly ray: RAPIER.Ray
  private currentDistance: number = C.distance
  private pivotHeight: number = C.pivotHeight
  private zoom = 1
  /** Recul restant à rendre au joueur (rad). */
  private recoil = 0

  constructor(rapier: RapierModule, private readonly physics: RAPIER.World) {
    this.camera = new THREE.PerspectiveCamera(C.fov, 1, C.near, C.far)
    this.ray = new rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 })
  }

  /** Zoom courant (< 1 en visant) : la sensibilité doit le suivre. */
  get currentZoom() {
    return this.zoom
  }

  rotate(dx: number, dy: number, sensitivity: number) {
    this.yaw -= dx * C.sensitivity * sensitivity
    this.setPitch(this.pitch - dy * C.sensitivity * sensitivity)
  }

  /** Relève la visée ; le recul se résorbe ensuite de lui-même. */
  kick(angle: number) {
    this.recoil += angle
    this.setPitch(this.pitch + angle)
  }

  look(yaw: number, pitch: number) {
    this.yaw = yaw
    this.recoil = 0
    this.setPitch(pitch)
  }

  /** Direction de visée (centre de l'écran), vecteur unitaire. */
  forward(out: THREE.Vector3) {
    const cosPitch = Math.cos(this.pitch)
    return out.set(-Math.sin(this.yaw) * cosPitch, Math.sin(this.pitch), -Math.cos(this.yaw) * cosPitch)
  }

  /**
   * @param feet position (interpolée) des pieds du joueur
   */
  update(feet: THREE.Vector3, view: CameraView, frameDt: number) {
    const recovered = this.recoil * Math.min(1, frameDt * C.recoilRecovery)
    this.recoil -= recovered
    this.setPitch(this.pitch - recovered)
    this.updateZoom(view.zoom, frameDt)

    const pivotHeight = view.crouched ? C.crouchPivotHeight : C.pivotHeight
    this.pivotHeight += (pivotHeight - this.pivotHeight) * Math.min(1, frameDt * C.crouchSpeed)
    this.head.set(feet.x, feet.y + this.pivotHeight, feet.z)

    // 1) Décalage d'épaule, raccourci si un mur est collé au joueur.
    this.right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw))
    const shoulder = this.clearDistance(this.head, this.right, C.shoulderOffset, 0)
    this.pivot.copy(this.head).addScaledVector(this.right, shoulder)

    // 2) Recul derrière le pivot, raccourci par les obstacles.
    this.forward(this.back).negate()
    const target = this.clearDistance(this.pivot, this.back, view.aiming ? C.aimDistance : C.distance, C.minDistance)

    // On se rapproche instantanément d'un obstacle (jamais de mur entre caméra et
    // joueur) ; tout le reste se fait en douceur.
    const smoothed = THREE.MathUtils.lerp(this.currentDistance, target, Math.min(1, frameDt * C.recoverSpeed * (view.aiming ? 2 : 1)))
    const limit = this.clearDistance(this.pivot, this.back, Math.max(smoothed, target), C.minDistance)
    this.currentDistance = Math.min(smoothed, limit)

    this.camera.position.copy(this.pivot).addScaledVector(this.back, this.currentDistance)
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ')
  }

  resize(width: number, height: number) {
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
  }

  private setPitch(pitch: number) {
    this.pitch = THREE.MathUtils.clamp(pitch, C.minPitch, C.maxPitch)
  }

  private updateZoom(target: number, frameDt: number) {
    this.zoom += (target - this.zoom) * Math.min(1, frameDt * C.zoomSpeed)
    const fov = this.fov * this.zoom
    if (Math.abs(fov - this.camera.fov) < 1e-3) return
    this.camera.fov = fov
    this.camera.updateProjectionMatrix()
  }

  /** Distance libre depuis `origin` dans `dir` (unitaire), bornée à [min, max]. */
  private clearDistance(origin: THREE.Vector3, dir: THREE.Vector3, max: number, min: number) {
    this.ray.origin = origin
    this.ray.dir = dir
    const hit = this.physics.castRay(this.ray, max, true, undefined, STATIC_ONLY)
    if (!hit) return max
    return Math.max(min, hit.timeOfImpact - C.collisionMargin)
  }
}
