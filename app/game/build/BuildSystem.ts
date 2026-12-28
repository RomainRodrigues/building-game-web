import * as THREE from 'three/webgpu'
import { CONFIG } from '../config'
import { PASSABLE_GROUPS, STATIC_ONLY, type RAPIER, type RapierModule } from '../physics/rapier'
import { computePlacement, type BuildAim, type PieceSpec, type PieceType, type Vec3 } from './BuildGrid'
import { StructureGraph, type Collapse } from './Structure'
import { decodeRampRoute, doorColumn, isValidEdit, NO_EDIT, rampExitDir, type EditCode } from './Edit'
import { editSurface, pickSurface, type EditSurface, type SurfaceHit } from './EditSurface'
import { growthOver, MATERIALS, maxHpOf, type MaterialType } from './materials'
import { doorAngle, doorLeaf, doorLeafShape, doorRect, isAlongX, panelPoint, pieceShapes, type DoorState } from './PieceShapes'
import { createModelGeometry, createShapeCollider, createShapeGeometry } from './pieceGeometry'
import { buildProgress, PieceMaterialSet } from './pieceMaterials'
import { doorModel, pieceModel } from './pieceModel'

/** Identifiant du personnage qui a posé la pièce. */
export type OwnerId = number

/** Battant d'une porte : il tourne autour de sa charnière. */
interface Door {
  readonly column: number
  readonly leaf: PieceMesh
  collider: RAPIER.Collider
  state: DoorState
}

/** Mesh d'une pièce ou d'un battant, et le plan bleu de ce qui reste à construire. */
interface PieceMesh {
  readonly solid: THREE.Mesh
  readonly blueprint: THREE.Mesh
}

interface Piece {
  readonly spec: PieceSpec
  readonly owner: OwnerId
  readonly material: MaterialType
  readonly model: PieceMesh
  readonly body: RAPIER.RigidBody
  readonly maxHp: number
  door: Door | null
  colliders: RAPIER.Collider[]
  edit: EditCode
  /** Pièce telle que la voit le placement : une rampe éditée monte dans son nouveau sens. */
  effective: PieceSpec
  /** Plan sur lequel on dessine, pour viser la pièce à travers ses trous. */
  readonly surface: EditSurface
  hp: number
  /** Points de vie encore à gagner avant la fin de la construction. */
  growthLeft: number
  readonly growthTotal: number
  /** Temps depuis la pose (animation d'apparition). */
  age: number
  /** Plus rien ne la relie au sol : elle est encore là, mais va tomber. */
  doomed: boolean
}

/** Vue en lecture seule d'une pièce. */
export type PieceView = Readonly<Pick<Piece, 'spec' | 'owner' | 'material' | 'edit' | 'hp' | 'maxHp' | 'doomed'>> & {
  readonly door: Readonly<Pick<Door, 'state' | 'column'>> | null
}

export interface BuildPreview {
  readonly spec: PieceSpec
  readonly valid: boolean
  /** À poser d'un clic : le clic maintenu ne le pose pas. */
  readonly singleClick: boolean
}

/** Volume simple d'une forme de pièce, et ses arêtes. */
export interface BlueprintGeometry {
  readonly solid: THREE.BufferGeometry
  readonly edges: THREE.BufferGeometry
}

interface FallingPiece {
  readonly piece: Piece
  /** Temps restant avant sa chute (s). */
  delay: number
}

const GHOST_VALID = '#38b6ff'
const GHOST_INVALID = '#ff4f5e'
const GHOST_OPACITY = 0.42
const GHOST_EDGE_OPACITY = 0.9
/** Angle (degrés) à partir duquel une arête est tracée. */
const EDGE_ANGLE = 20
/** Le fantôme est un peu plus grand que la pièce, pour ne pas scintiller contre ses voisines. */
const GHOST_SCALE = 1.004
/** Le fantôme est dessiné après les objets opaques. */
const GHOST_RENDER_ORDER = 10
/** Échelle d'une pièce à l'instant de sa pose. */
const POP_START_SCALE = 0.55
/** Sous cette part de points de vie, une pièce paraît fissurée. */
const DAMAGED_RATIO = 0.5

/**
 * Pose, aperçu ("fantôme"), édition, dégâts et destruction des constructions.
 * Chaque pièce = un mesh + un ou plusieurs colliders, tirés des mêmes volumes
 * (voir `PieceShapes.ts`). Les appuis et effondrements sont délégués à `StructureGraph`.
 */
export class BuildSystem {
  /** Une pièce disparaît (détruite ou effondrée) : débris et sons. */
  onPieceRemoved?: (piece: PieceView) => void

  private readonly pieces = new Map<string, Piece>()
  private readonly byCollider = new Map<number, Piece>()
  /** Pièces en construction ou en cours d'apparition. */
  private readonly changing = new Set<Piece>()
  /** Pièces qui ne tiennent plus, en attente de leur vague. */
  private readonly falling: FallingPiece[] = []
  private readonly structure = new StructureGraph()
  /** Portes en train de s'ouvrir ou de se fermer. */
  private readonly swinging = new Set<Piece>()
  /** Géométries partagées par toutes les pièces de même forme (et de même matériau). */
  private readonly models = new Map<string, THREE.BufferGeometry>()
  private readonly blueprints = new Map<string, BlueprintGeometry>()
  private readonly materials = new PieceMaterialSet()
  private readonly ghostMaterial: THREE.MeshBasicMaterial
  private readonly ghostEdgeMaterial: THREE.LineBasicMaterial
  private readonly ghost: THREE.Mesh
  private readonly ghostEdges: THREE.LineSegments
  private readonly ray: RAPIER.Ray
  private readonly surfaceHit: SurfaceHit = { s: 0, t: 0, distance: 0 }
  private _preview: BuildPreview | null = null

  constructor(
    private readonly scene: THREE.Scene,
    private readonly rapier: RapierModule,
    private readonly physics: RAPIER.World,
  ) {
    this.ghostMaterial = new THREE.MeshBasicMaterial({
      color: GHOST_VALID,
      transparent: true,
      opacity: GHOST_OPACITY,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
    this.ghostEdgeMaterial = new THREE.LineBasicMaterial({
      color: GHOST_VALID, transparent: true, opacity: GHOST_EDGE_OPACITY, depthWrite: false,
    })
    this.ghost = new THREE.Mesh(new THREE.BufferGeometry(), this.ghostMaterial)
    this.ghostEdges = new THREE.LineSegments(new THREE.BufferGeometry(), this.ghostEdgeMaterial)
    this.ghostEdges.renderOrder = GHOST_RENDER_ORDER
    this.ghost.add(this.ghostEdges)
    this.ghost.visible = false
    this.ghost.scale.setScalar(GHOST_SCALE)
    this.ghost.renderOrder = GHOST_RENDER_ORDER
    scene.add(this.ghost)

    this.ray = new rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 })
  }

  get pieceCount() {
    return this.pieces.size
  }

  get preview(): BuildPreview | null {
    return this._preview
  }

  /** Construction progressive, animations de pose et d'effondrement. */
  update(dt: number) {
    for (const piece of this.changing) {
      piece.age += dt
      if (piece.growthLeft > 0) {
        const gain = Math.min(piece.growthLeft, growthOver(piece.material, piece.spec.type, dt))
        piece.growthLeft -= gain
        piece.hp += gain
        this.refreshMaterial(piece)
        this.refreshProgress(piece)
      }
      const progress = Math.min(1, piece.age / CONFIG.build.popDuration)
      piece.model.solid.scale.setScalar(POP_START_SCALE + (1 - POP_START_SCALE) * easeOutBack(progress))
      if (progress >= 1 && piece.growthLeft <= 0) this.changing.delete(piece)
    }
    for (const piece of this.swinging) this.swingDoor(piece, dt)
    for (let i = this.falling.length - 1; i >= 0; i--) {
      const fall = this.falling[i]!
      fall.delay -= dt
      if (fall.delay > 0) continue
      this.falling.splice(i, 1)
      // Un tir a pu la détruire entre-temps.
      if (this.pieces.get(fall.piece.spec.key) === fall.piece) this.removePiece(fall.piece)
    }
  }

  hidePreview() {
    this._preview = null
    this.ghost.visible = false
  }

  /** Recalcule l'aperçu. `type = null` le masque (aucune pièce sélectionnée). */
  updatePreview(type: PieceType | null, aim: BuildAim, affordable = true) {
    if (!type) {
      this.hidePreview()
      return
    }
    const { spec: wanted, fallbacks, singleClick } = computePlacement(type, aim, this.lookup)
    const occupied = this.pieces.has(wanted.key)
    // Sans appui là où on vise (dans le vide), on se rabat plus près du joueur.
    const found = occupied ? undefined : [wanted, ...fallbacks].find((candidate) => this.canPlace(candidate))
    const spec = found ?? wanted
    const valid = affordable && found !== undefined
    this._preview = { spec, valid, singleClick }
    // Emplacement déjà construit : rien à montrer.
    this.ghost.visible = !occupied
    const { solid, edges } = this.blueprintOf(spec, NO_EDIT)
    this.ghost.geometry = solid
    this.ghostEdges.geometry = edges
    this.ghost.position.set(spec.x, spec.y, spec.z)
    const color = valid ? GHOST_VALID : GHOST_INVALID
    this.ghostMaterial.color.set(color)
    this.ghostEdgeMaterial.color.set(color)
  }

  /** Distance libre dans l'axe `dir` avant le premier obstacle (décor, sol ou pièce). */
  clearance(origin: THREE.Vector3, dir: THREE.Vector3, maxDistance: number) {
    return this.castStatic(origin, dir, maxDistance)?.timeOfImpact ?? Infinity
  }

  canPlace(spec: PieceSpec) {
    if (this.pieces.has(spec.key) || spec.level < 0) return false
    const limit = CONFIG.world.halfSize
    if (Math.abs(spec.x) > limit || Math.abs(spec.z) > limit) return false
    // Une pièce doit toucher le sol ou une construction déjà reliée au sol.
    return this.structure.isSupported(spec)
  }

  /** Pose une pièce si l'emplacement est libre et soutenu. Renvoie `false` sinon. */
  place(spec: PieceSpec, owner: OwnerId, material: MaterialType, finished = false): boolean {
    if (!this.canPlace(spec)) return false
    const model = this.createMesh(this.modelOf(spec, NO_EDIT, material), material)
    model.solid.position.set(spec.x, spec.y, spec.z)
    this.scene.add(model.solid)

    const body = this.physics.createRigidBody(this.rapier.RigidBodyDesc.fixed().setTranslation(spec.x, spec.y, spec.z))
    const maxHp = maxHpOf(material, spec.type)
    const hp = finished ? maxHp : MATERIALS[material].initialHp
    const piece: Piece = {
      spec, owner, material, model, body, maxHp, hp,
      door: null,
      colliders: [],
      edit: NO_EDIT,
      effective: spec,
      surface: editSurface(spec),
      growthLeft: maxHp - hp,
      growthTotal: maxHp - hp,
      age: 0,
      doomed: false,
    }
    this.pieces.set(spec.key, piece)
    this.changing.add(piece)
    model.solid.scale.setScalar(POP_START_SCALE)
    this.refreshProgress(piece)
    this.rebuildColliders(piece)
    this.structure.add(spec)
    return true
  }

  /** Pièce visée par le rayon, ou `null` (les personnages sont ignorés). */
  pieceAlongRay(origin: THREE.Vector3, dir: THREE.Vector3, maxDistance: number): PieceView | null {
    const hit = this.castStatic(origin, dir, maxDistance)
    return hit ? this.pieceOfCollider(hit.collider.handle) : null
  }

  /**
   * Pièce de `owner` à éditer dans l'axe du regard. Une pièce déjà éditée se vise aussi à
   * travers ses trous : sinon on ne pourrait pas refermer une porte en la regardant.
   */
  editableAlongRay(origin: THREE.Vector3, dir: THREE.Vector3, maxDistance: number, owner: OwnerId): PieceView | null {
    const hit = this.castStatic(origin, dir, maxDistance)
    let found = hit ? this.pieceOfCollider(hit.collider.handle) : null
    let nearest = hit?.timeOfImpact ?? maxDistance
    for (const piece of this.pieces.values()) {
      if (piece.owner !== owner || piece.edit === NO_EDIT || piece.doomed) continue
      if (!pickSurface(piece.surface, origin, dir, nearest, this.surfaceHit)) continue
      nearest = this.surfaceHit.distance
      found = piece
    }
    return found?.owner === owner && !found.doomed ? found : null
  }

  /** Porte visée, ouverte ou fermée : on vise l'ouverture, pas le battant. */
  doorAlongRay(origin: THREE.Vector3, dir: THREE.Vector3, maxDistance: number): PieceView | null {
    const hit = this.castStatic(origin, dir, maxDistance)
    const nearest = hit ? hit.timeOfImpact + CONFIG.build.thickness : maxDistance
    for (const piece of this.pieces.values()) {
      if (!piece.door || !pickSurface(piece.surface, origin, dir, nearest, this.surfaceHit)) continue
      const { left, right, top } = doorRect(piece.door.column)
      const p = (this.surfaceHit.s - 0.5) * CONFIG.build.tile
      const q = (this.surfaceHit.t - 0.5) * CONFIG.build.height
      if (p >= left && p <= right && q <= top) return piece
    }
    return null
  }

  /**
   * Ouvre une porte du côté opposé à `from`, ou la referme. Renvoie son nouvel état, ou
   * `null` si la pièce n'a pas de porte.
   */
  toggleDoor(key: string, from: Vec3): DoorState | null {
    const piece = this.pieces.get(key)
    if (!piece?.door) return null
    const { spec, door } = piece
    const across = isAlongX(spec) ? from.z - spec.z : from.x - spec.x
    door.state = door.state !== 'closed' ? 'closed' : across >= 0 ? 'negative' : 'positive'
    this.byCollider.delete(door.collider.handle)
    this.physics.removeCollider(door.collider, false)
    piece.colliders.splice(piece.colliders.indexOf(door.collider), 1)
    door.collider = this.createDoorCollider(piece, door.column, door.state)
    this.swinging.add(piece)
    return door.state
  }

  /** Masque l'affichage d'une pièce pendant qu'on l'édite ; ses collisions restent. */
  setHidden(key: string, hidden: boolean) {
    const piece = this.pieces.get(key)
    if (piece) piece.model.solid.visible = !hidden
  }

  pieceOfCollider(handle: number): PieceView | null {
    return this.byCollider.get(handle) ?? null
  }

  getPiece(key: string): PieceView | null {
    return this.pieces.get(key) ?? null
  }

  /** Pièces existantes, dans l'ordre de pose. */
  all(): IterableIterator<PieceView> {
    return this.pieces.values()
  }

  /**
   * Applique une édition (`NO_EDIT` réinitialise). Ce qui ne touche plus la nouvelle forme
   * peut s'effondrer. Renvoie `false` si la pièce n'existe plus ou si l'édition est invalide.
   */
  applyEdit(key: string, edit: EditCode): boolean {
    const piece = this.pieces.get(key)
    if (!piece || piece.doomed || !isValidEdit(piece.spec.type, edit)) return false
    if (piece.edit === edit) return true
    const { spec, material, model } = piece
    piece.edit = edit
    piece.effective = spec.type === 'ramp' ? { ...spec, dir: rampExitDir(decodeRampRoute(spec, edit)) } : spec
    model.solid.geometry = model.blueprint.geometry = this.modelOf(spec, edit, material)
    this.rebuildColliders(piece)
    this.rebuildDoor(piece)
    this.collapse(this.structure.reshape(key, edit))
    return true
  }

  /** Inflige des dégâts à une pièce. Renvoie `true` si elle est détruite. */
  damage(key: string, amount: number): boolean {
    const piece = this.pieces.get(key)
    if (!piece) return false
    piece.hp -= amount
    if (piece.hp <= 0) {
      this.destroy(key)
      return true
    }
    this.refreshMaterial(piece)
    return false
  }

  /**
   * Détruit une pièce ; tout ce qui ne tient plus sans elle s'effondre ensuite, par vagues.
   * Renvoie le nombre total de pièces perdues.
   */
  destroy(key: string): number {
    const piece = this.pieces.get(key)
    if (!piece) return 0
    const collapsed = this.structure.remove(key)
    this.removePiece(piece)
    this.collapse(collapsed)
    return collapsed.length + 1
  }

  /**
   * Programme la chute de pièces déjà sorties du graphe des appuis. Chacune reste solide
   * jusqu'à sa vague, mais ne porte plus rien et ne s'édite plus.
   */
  private collapse(collapsed: readonly Collapse[]) {
    const { collapseStep, collapseMaxDuration } = CONFIG.build
    const lastWave = Math.max(1, collapsed.at(-1)?.wave ?? 0)
    const step = Math.min(collapseStep, collapseMaxDuration / lastWave)
    for (const { key, wave } of collapsed) {
      const piece = this.pieces.get(key)!
      piece.doomed = true
      this.falling.push({ piece, delay: wave * step })
    }
  }

  private removePiece(piece: Piece) {
    this.detach(piece)
    this.scene.remove(piece.model.solid)
    this.onPieceRemoved?.(piece)
  }

  /** Retire tout, sans débris. */
  clear() {
    for (const piece of [...this.pieces.values()]) {
      this.detach(piece)
      this.scene.remove(piece.model.solid)
    }
    this.falling.length = 0
    this.structure.clear()
  }

  dispose() {
    this.clear()
    this.scene.remove(this.ghost)
    for (const model of this.models.values()) model.dispose()
    for (const { solid, edges } of this.blueprints.values()) {
      solid.dispose()
      edges.dispose()
    }
    this.materials.dispose()
    this.ghostMaterial.dispose()
    this.ghostEdgeMaterial.dispose()
  }

  private readonly lookup = (key: string) => this.pieces.get(key)?.effective

  private castStatic(origin: THREE.Vector3, dir: THREE.Vector3, maxDistance: number) {
    this.ray.origin = origin
    this.ray.dir = dir
    return this.physics.castRay(this.ray, maxDistance, true, undefined, STATIC_ONLY)
  }

  /** Volume simple d'une pièce, éditée ou non : aperçu de pose et plan d'édition. */
  blueprintOf(spec: PieceSpec, edit: EditCode): BlueprintGeometry {
    const key = shapeKey(spec, edit)
    let blueprint = this.blueprints.get(key)
    if (!blueprint) {
      const column = doorColumn(spec.type, edit)
      const leaf = column === null ? [] : [doorLeafShape(spec, column, 'closed')]
      const solid = createShapeGeometry([...pieceShapes(spec, edit), ...leaf])
      blueprint = { solid, edges: new THREE.EdgesGeometry(solid, EDGE_ANGLE) }
      this.blueprints.set(key, blueprint)
    }
    return blueprint
  }

  private modelOf(spec: PieceSpec, edit: EditCode, material: MaterialType) {
    const key = `${material}:${shapeKey(spec, edit)}`
    let model = this.models.get(key)
    if (!model) {
      model = createModelGeometry(pieceModel(spec, edit, material))
      this.models.set(key, model)
    }
    return model
  }

  private doorModelOf(spec: PieceSpec, column: number, material: MaterialType) {
    const key = `${material}:door:${isAlongX(spec) ? 'x' : 'z'}`
    let model = this.models.get(key)
    if (!model) {
      model = createModelGeometry(doorModel(spec, column, material))
      this.models.set(key, model)
    }
    return model
  }

  private createMesh(geometry: THREE.BufferGeometry, material: MaterialType): PieceMesh {
    const { intact, blueprint } = this.materials.get(material)
    const solid = new THREE.Mesh(geometry, intact)
    solid.castShadow = true
    solid.receiveShadow = true
    const plan = new THREE.Mesh(geometry, blueprint)
    solid.add(plan)
    return { solid, blueprint: plan }
  }

  /** Remplace le battant après une édition : une porte neuve est fermée. */
  private rebuildDoor(piece: Piece) {
    const { spec, material, model } = piece
    if (piece.door) model.solid.remove(piece.door.leaf.solid)
    this.swinging.delete(piece)
    piece.door = null
    const column = doorColumn(spec.type, piece.edit)
    if (column === null) return
    const leaf = this.createMesh(this.doorModelOf(spec, column, material), material)
    const { x, y, z } = panelPoint(spec, doorLeaf(column).hinge, 0)
    leaf.solid.position.set(x, y, z)
    model.solid.add(leaf.solid)
    piece.door = { column, leaf, state: 'closed', collider: this.createDoorCollider(piece, column, 'closed') }
    this.refreshMaterial(piece)
    this.refreshProgress(piece)
  }

  private createDoorCollider(piece: Piece, column: number, state: DoorState) {
    const desc = createShapeCollider(this.rapier, doorLeafShape(piece.spec, column, state))
    if (state !== 'closed') desc.setCollisionGroups(PASSABLE_GROUPS)
    return this.addCollider(piece, desc)
  }

  private swingDoor(piece: Piece, dt: number) {
    const door = piece.door!
    const { rotation } = door.leaf.solid
    const target = doorAngle(piece.spec, door.state)
    const step = ((Math.PI / 2) / CONFIG.build.doorDuration) * dt
    rotation.y += THREE.MathUtils.clamp(target - rotation.y, -step, step)
    if (rotation.y === target) this.swinging.delete(piece)
  }

  private rebuildColliders(piece: Piece) {
    this.releaseColliders(piece)
    for (const shape of pieceShapes(piece.spec, piece.edit)) {
      this.addCollider(piece, createShapeCollider(this.rapier, shape))
    }
  }

  private addCollider(piece: Piece, desc: RAPIER.ColliderDesc) {
    const collider = this.physics.createCollider(desc, piece.body)
    piece.colliders.push(collider)
    this.byCollider.set(collider.handle, piece)
    return collider
  }

  private releaseColliders(piece: Piece) {
    for (const collider of piece.colliders) {
      this.byCollider.delete(collider.handle)
      this.physics.removeCollider(collider, false)
    }
    piece.colliders = []
  }

  private refreshMaterial(piece: Piece) {
    // Une pièce en construction n'est pas abîmée : on compare à ce qu'elle devrait avoir.
    const damaged = piece.hp < (piece.maxHp - piece.growthLeft) * DAMAGED_RATIO
    const { intact, damaged: cracked } = this.materials.get(piece.material)
    const material = damaged ? cracked : intact
    piece.model.solid.material = material
    if (piece.door) piece.door.leaf.solid.material = material
  }

  /** Montre les éléments déjà posés, et le reste en plan bleu. */
  private refreshProgress({ model, door, growthLeft, growthTotal }: Piece) {
    const progress = buildProgress(growthTotal > 0 ? 1 - growthLeft / growthTotal : 1)
    for (const mesh of door ? [model, door.leaf] : [model]) {
      mesh.solid.userData.progress = mesh.blueprint.userData.progress = progress
      mesh.blueprint.visible = growthLeft > 0
    }
  }

  /** Retire la pièce de la simulation ; son mesh reste à la charge de l'appelant. */
  private detach(piece: Piece) {
    for (const collider of piece.colliders) this.byCollider.delete(collider.handle)
    this.physics.removeRigidBody(piece.body)
    this.pieces.delete(piece.spec.key)
    this.changing.delete(piece)
    this.swinging.delete(piece)
  }
}

/** Interpolation avec un léger dépassement, pour une pose qui "claque". */
function easeOutBack(t: number) {
  const overshoot = 1.7
  const p = t - 1
  return 1 + (overshoot + 1) * p * p * p + overshoot * p * p
}

/** Deux pièces de même clé ont la même forme, à leur position près. */
function shapeKey(spec: PieceSpec, edit: EditCode) {
  const orientation = spec.type === 'wall' ? (spec.sx > spec.sz ? 'x' : 'z') : spec.type === 'ramp' ? spec.dir : ''
  return `${spec.type}:${orientation}:${edit}`
}
