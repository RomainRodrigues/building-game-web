import * as THREE from 'three/webgpu'
import { CONFIG } from '../config'
import type { RAPIER, RapierModule } from '../physics/rapier'
import { createRandom } from '../utils/random'
import { Props } from './Props'
import { createGroundTexture, createSkyTexture, createStormTexture } from './textures'

const SKY_TOP = '#1f6fe0'
const SKY_MIDDLE = '#63b4ff'
const HORIZON = '#b9e4ff'
const FOG_NEAR = 90
const FOG_FAR = 320
const SKY_RADIUS = 420

const CLOUD_SEED = 21
const CLOUD_COUNT = 16
const CLOUD_DRIFT = 1.2

/** Le soleil suit le joueur : décalage de la lumière par rapport à lui. */
const SUN_OFFSET = new THREE.Vector3(38, 62, 30)
const SHADOW_MAP_SIZE = { low: 1024, high: 2048 } as const
const SHADOW_HALF_EXTENT = 48
const SHADOW_FAR = 180
const SHADOW_BIAS = -0.0004
const SHADOW_NORMAL_BIAS = 0.04

/** La mer entoure l'île, un peu plus bas. */
const SEA_LEVEL = -3
const STORM_HEIGHT = 120

/** Décor : ciel, lumières, île, mer, zone de tempête et éléments destructibles. */
export class World {
  readonly props: Props
  private readonly sun: THREE.DirectionalLight
  private readonly sky: THREE.Mesh
  private readonly clouds = new THREE.Group()
  private readonly storm: THREE.Mesh
  private readonly disposables: { dispose(): void }[] = []

  constructor(
    private readonly scene: THREE.Scene,
    private readonly rapier: RapierModule,
    private readonly physics: RAPIER.World,
    spawns: readonly THREE.Vector3[],
    quality: 'low' | 'high',
  ) {
    scene.background = new THREE.Color(HORIZON)
    scene.fog = new THREE.Fog(HORIZON, FOG_NEAR, FOG_FAR)
    scene.add(new THREE.HemisphereLight('#dff1ff', '#8fa86c', 1.9))

    this.sun = createSun(SHADOW_MAP_SIZE[quality])
    scene.add(this.sun, this.sun.target)

    this.sky = this.createSky()
    this.createClouds()
    this.createGround()
    this.storm = this.createStorm()
    this.props = new Props(scene, rapier, physics, spawns)
  }

  /** Recentre la lumière (donc la zone d'ombres) et le ciel sur le joueur. */
  render(focus: THREE.Vector3, frameDt: number) {
    this.sun.position.copy(focus).add(SUN_OFFSET)
    this.sun.target.position.copy(focus)
    this.sky.position.set(focus.x, 0, focus.z)
    this.clouds.position.x = (this.clouds.position.x + CLOUD_DRIFT * frameDt) % SKY_RADIUS
    this.storm.rotation.y += frameDt * 0.02
  }

  /** Affiche la limite de la zone sûre, ou la masque (`null`). */
  setStormRadius(radius: number | null) {
    this.storm.visible = radius !== null
    if (radius !== null) this.storm.scale.set(radius, 1, radius)
  }

  dispose() {
    this.props.dispose()
    for (const resource of this.disposables) resource.dispose()
    this.disposables.length = 0
  }

  private track<T extends { dispose(): void }>(resource: T): T {
    this.disposables.push(resource)
    return resource
  }

  private createSky() {
    const sky = new THREE.Mesh(
      this.track(new THREE.SphereGeometry(SKY_RADIUS, 24, 16)),
      this.track(new THREE.MeshBasicMaterial({
        map: this.track(createSkyTexture(SKY_TOP, SKY_MIDDLE, HORIZON)),
        side: THREE.BackSide,
        fog: false,
        depthWrite: false,
      })),
    )
    sky.renderOrder = -1
    this.scene.add(sky)
    return sky
  }

  private createClouds() {
    const rng = createRandom(CLOUD_SEED)
    const geometry = this.track(new THREE.IcosahedronGeometry(1, 2))
    const material = this.track(new THREE.MeshBasicMaterial({ color: '#ffffff', fog: false, transparent: true, opacity: 0.9 }))
    for (let i = 0; i < CLOUD_COUNT; i++) {
      const angle = rng.range(0, Math.PI * 2)
      const distance = rng.range(140, 330)
      const altitude = rng.range(70, 130)
      for (let k = 0; k < 4; k++) {
        const puff = new THREE.Mesh(geometry, material)
        const size = rng.range(7, 15)
        puff.scale.set(size * 1.7, size * 0.55, size)
        puff.position.set(
          Math.cos(angle) * distance + (k - 1.5) * 13,
          altitude + rng.range(-2, 3),
          Math.sin(angle) * distance + rng.range(-7, 7),
        )
        this.clouds.add(puff)
      }
    }
    this.scene.add(this.clouds)
  }

  private createGround() {
    const { halfSize } = CONFIG.world
    const size = halfSize * 2
    const texture = this.track(createGroundTexture())
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping
    texture.repeat.setScalar(size / CONFIG.build.tile)

    const ground = new THREE.Mesh(
      this.track(new THREE.PlaneGeometry(size, size)),
      this.track(new THREE.MeshStandardMaterial({ map: texture, roughness: 0.95 })),
    )
    ground.rotation.x = -Math.PI / 2
    ground.receiveShadow = true

    const cliff = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(size, -SEA_LEVEL * 2, size)),
      this.track(new THREE.MeshStandardMaterial({ color: '#c9a26b', roughness: 1 })),
    )
    // Juste sous le sol, pour ne pas scintiller avec lui.
    cliff.position.y = SEA_LEVEL - 0.05

    const sea = new THREE.Mesh(
      this.track(new THREE.CircleGeometry(SKY_RADIUS, 48)),
      this.track(new THREE.MeshStandardMaterial({ color: '#2fa8d8', roughness: 0.25, metalness: 0.1 })),
    )
    sea.rotation.x = -Math.PI / 2
    sea.position.y = SEA_LEVEL
    this.scene.add(ground, cliff, sea)

    // Dalle épaisse dont le dessus est en y = 0.
    const groundThickness = 0.5
    const body = this.physics.createRigidBody(this.rapier.RigidBodyDesc.fixed().setTranslation(0, -groundThickness, 0))
    this.physics.createCollider(this.rapier.ColliderDesc.cuboid(halfSize, groundThickness, halfSize), body)
  }

  private createStorm() {
    const texture = this.track(createStormTexture())
    texture.wrapS = THREE.RepeatWrapping
    texture.repeat.set(6, 1)
    const storm = new THREE.Mesh(
      this.track(new THREE.CylinderGeometry(1, 1, STORM_HEIGHT, 72, 1, true)),
      this.track(new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
        depthWrite: false,
        fog: false,
      })),
    )
    storm.position.y = STORM_HEIGHT / 2 + SEA_LEVEL
    storm.visible = false
    this.scene.add(storm)
    return storm
  }
}

function createSun(shadowMapSize: number) {
  const sun = new THREE.DirectionalLight('#fff0d2', 2.3)
  sun.position.copy(SUN_OFFSET)
  sun.castShadow = true
  sun.shadow.mapSize.setScalar(shadowMapSize)
  sun.shadow.bias = SHADOW_BIAS
  sun.shadow.normalBias = SHADOW_NORMAL_BIAS
  const camera = sun.shadow.camera
  camera.left = camera.bottom = -SHADOW_HALF_EXTENT
  camera.right = camera.top = SHADOW_HALF_EXTENT
  camera.near = 1
  camera.far = SHADOW_FAR
  return sun
}
