import * as THREE from 'three/webgpu'
import { CONFIG } from '../config'
import { createRandom } from '../utils/random'

const TRACER_COUNT = 48
const TRACER_LIFE = 0.09
const TRACER_COLOR = '#ffe9a3'
const DEBRIS_COUNT = 320
const DEBRIS_LIFE = 0.9
const FLASH_LIFE = 0.045
const FLASH_COUNT = 4
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0)
const UP = new THREE.Vector3(0, 1, 0)

interface Particle {
  readonly position: THREE.Vector3
  readonly velocity: THREE.Vector3
  life: number
  size: number
}

/** Effets visuels courts : traçantes, éclairs de tir, éclats. Tout est préalloué. */
export class Effects {
  private readonly rng = createRandom(77)
  private readonly tracers: { mesh: THREE.Mesh, life: number }[] = []
  private readonly flashes: { mesh: THREE.Mesh, life: number }[] = []
  private readonly debris: THREE.InstancedMesh
  private readonly particles: Particle[] = []
  private nextTracer = 0
  private nextFlash = 0
  private nextParticle = 0

  private readonly tracerGeometry = new THREE.CylinderGeometry(0.018, 0.018, 1, 5)
  private readonly tracerMaterial = new THREE.MeshBasicMaterial({ color: TRACER_COLOR, transparent: true, opacity: 0.75, depthWrite: false })
  private readonly flashGeometry = new THREE.IcosahedronGeometry(0.13, 0)
  private readonly flashMaterial = new THREE.MeshBasicMaterial({ color: '#fff0b0' })
  private readonly debrisGeometry = new THREE.BoxGeometry(1, 1, 1)
  private readonly debrisMaterial = new THREE.MeshStandardMaterial({ roughness: 0.8 })

  private readonly direction = new THREE.Vector3()
  private readonly matrix = new THREE.Matrix4()
  private readonly rotation = new THREE.Quaternion()
  private readonly euler = new THREE.Euler()
  private readonly scale = new THREE.Vector3()
  private readonly color = new THREE.Color()

  constructor(private readonly scene: THREE.Scene) {
    for (let i = 0; i < TRACER_COUNT; i++) this.tracers.push({ mesh: this.hiddenMesh(this.tracerGeometry, this.tracerMaterial), life: 0 })
    for (let i = 0; i < FLASH_COUNT; i++) this.flashes.push({ mesh: this.hiddenMesh(this.flashGeometry, this.flashMaterial), life: 0 })

    this.debris = new THREE.InstancedMesh(this.debrisGeometry, this.debrisMaterial, DEBRIS_COUNT)
    this.debris.frustumCulled = false
    for (let i = 0; i < DEBRIS_COUNT; i++) {
      this.particles.push({ position: new THREE.Vector3(), velocity: new THREE.Vector3(), life: 0, size: 0 })
      this.debris.setMatrixAt(i, HIDDEN)
      this.debris.setColorAt(i, this.color.set('#ffffff'))
    }
    scene.add(this.debris)
  }

  tracer(from: THREE.Vector3, to: THREE.Vector3) {
    this.direction.subVectors(to, from)
    const length = this.direction.length()
    if (length < 0.5) return
    const tracer = this.tracers[this.nextTracer]!
    this.nextTracer = (this.nextTracer + 1) % TRACER_COUNT
    tracer.life = TRACER_LIFE
    tracer.mesh.visible = true
    tracer.mesh.position.copy(from).addScaledVector(this.direction, 0.5)
    tracer.mesh.scale.set(1, length, 1)
    tracer.mesh.quaternion.setFromUnitVectors(UP, this.direction.divideScalar(length))
  }

  muzzleFlash(at: THREE.Vector3) {
    const flash = this.flashes[this.nextFlash]!
    this.nextFlash = (this.nextFlash + 1) % FLASH_COUNT
    flash.life = FLASH_LIFE
    flash.mesh.visible = true
    flash.mesh.position.copy(at)
    flash.mesh.scale.setScalar(this.rng.range(0.8, 1.5))
  }

  /**
   * Projette des éclats autour d'un point.
   * @param spread demi-étendue de la zone de départ (m)
   */
  burst(at: THREE.Vector3, color: string, count: number, speed: number, size: number, spread = 0) {
    const { rng } = this
    for (let i = 0; i < count; i++) {
      const index = this.nextParticle
      this.nextParticle = (index + 1) % DEBRIS_COUNT
      const particle = this.particles[index]!
      particle.life = DEBRIS_LIFE * rng.range(0.6, 1)
      particle.size = size * rng.range(0.5, 1.3)
      particle.position.set(at.x + rng.range(-spread, spread), at.y + rng.range(-spread, spread), at.z + rng.range(-spread, spread))
      particle.velocity.set(rng.range(-1, 1), rng.range(-0.2, 1.4), rng.range(-1, 1)).multiplyScalar(speed)
      this.debris.setColorAt(index, this.color.set(color).multiplyScalar(rng.range(0.75, 1.15)))
    }
    if (this.debris.instanceColor) this.debris.instanceColor.needsUpdate = true
  }

  update(dt: number) {
    for (const effect of this.tracers) fade(effect, dt)
    for (const effect of this.flashes) fade(effect, dt)
    let dirty = false
    this.particles.forEach((particle, i) => {
      if (particle.life <= 0) return
      dirty = true
      particle.life -= dt
      if (particle.life <= 0) {
        this.debris.setMatrixAt(i, HIDDEN)
        return
      }
      particle.velocity.y += CONFIG.world.gravity * 0.6 * dt
      particle.position.addScaledVector(particle.velocity, dt)
      const spin = particle.life * 9 + i
      this.rotation.setFromEuler(this.euler.set(spin, spin * 0.7, 0))
      const shrink = Math.min(1, particle.life / (DEBRIS_LIFE * 0.4))
      this.debris.setMatrixAt(i, this.matrix.compose(particle.position, this.rotation, this.scale.setScalar(particle.size * shrink)))
    })
    if (dirty) this.debris.instanceMatrix.needsUpdate = true
  }

  dispose() {
    this.debris.dispose()
    for (const resource of [
      this.tracerGeometry, this.tracerMaterial, this.flashGeometry, this.flashMaterial, this.debrisGeometry, this.debrisMaterial,
    ]) resource.dispose()
  }

  private hiddenMesh(geometry: THREE.BufferGeometry, material: THREE.Material) {
    const mesh = new THREE.Mesh(geometry, material)
    mesh.visible = false
    this.scene.add(mesh)
    return mesh
  }
}

function fade(effect: { mesh: THREE.Mesh, life: number }, dt: number) {
  if (effect.life <= 0) return
  effect.life -= dt
  if (effect.life <= 0) effect.mesh.visible = false
}
