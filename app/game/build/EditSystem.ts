import * as THREE from 'three/webgpu'
import type { BuildSystem, PieceView } from './BuildSystem'
import { createEditTileTexture, type EditTileLook } from '../world/textures'
import { DIR_VEC, type Dir, type PieceSpec } from './BuildGrid'
import { editGrid, NO_EDIT, rightOf, tileAt, type EditCode } from './Edit'
import { createGesture, type EditGesture } from './EditGesture'
import { editSurface, pickSurface, type EditSurface, type SurfaceHit } from './EditSurface'

/** Ce qui vient de se passer pendant l'édition : dessin changé, ou clic relâché. */
export type EditStep = 'changed' | 'released' | null

/** Édition validée, à appliquer à la pièce. */
export interface EditResult {
  readonly key: string
  readonly edit: EditCode
}

/** Forme obtenue, en filigrane sous la grille. */
const BLUEPRINT = { color: '#1f8fff', opacity: 0.14 }
const BLUEPRINT_EDGE = { color: '#d6f1ff', opacity: 0.6 }
const HOVER = { color: '#ffffff', opacity: 0.3 }
const CHEVRON = { color: '#ffffff', opacity: 1 }

/** Points testés entre deux ticks : un geste rapide ne saute aucune tuile. */
const SWEEP_STEPS = 12
/** Espace entre deux cases (m), et écart entre une case et ce qui se dessine dessus. */
const TILE_GAP = 0.14
const LAYER_GAP = 0.02
/** Taille du chevron dans sa case. */
const CHEVRON_FILL = 0.62
/** Dessinés par-dessus les pièces, dans cet ordre. */
const RENDER_ORDER = { blueprint: 20, tiles: 21, hover: 22, chevrons: 23 }

/** Case affichée, et son chevron pour une rampe. */
interface TileView {
  readonly tile: number
  readonly mesh: THREE.Mesh
  readonly chevron: THREE.Mesh | null
}

interface Session {
  readonly spec: PieceSpec
  /** Édition de la pièce en ouvrant la grille. */
  readonly initial: EditCode
  readonly surface: EditSurface
  readonly gesture: EditGesture
  hovered: number | null
  /** Un geste est en cours sur la grille. */
  drawing: boolean
}

/**
 * Mode édition (section 8 de `docs/construction.md`) : affiche la pièce en plan bleu avec
 * sa grille, suit le geste du joueur et montre en direct la forme obtenue.
 * Les règles sont dans `Edit.ts` et `EditGesture.ts`.
 */
export class EditSystem {
  private session: Session | null = null
  private readonly overlay = new THREE.Group()
  private readonly tiles = new THREE.Group()
  private readonly blueprint: THREE.Mesh
  private readonly blueprintEdges: THREE.LineSegments
  private readonly hover: THREE.Mesh
  private readonly tileGeometry = new THREE.PlaneGeometry(1, 1)
  private readonly chevronGeometry = createChevronGeometry()
  private readonly tileMaterials: Readonly<Record<EditTileLook, THREE.MeshBasicMaterial>> = {
    kept: tileMaterial('kept'),
    removed: tileMaterial('removed'),
    invalid: tileMaterial('invalid'),
    idle: tileMaterial('idle'),
  }

  private readonly materials = {
    hover: flatMaterial(HOVER),
    chevron: flatMaterial(CHEVRON),
    blueprint: flatMaterial(BLUEPRINT),
    edge: new THREE.LineBasicMaterial({ ...BLUEPRINT_EDGE, transparent: true, depthWrite: false }),
  }

  private views: TileView[] = []
  private readonly hit: SurfaceHit = { s: 0, t: 0, distance: 0 }
  /** Visée du tick précédent, pour balayer le geste de l'un à l'autre. */
  private readonly lastOrigin = new THREE.Vector3()
  private readonly lastDir = new THREE.Vector3()
  private readonly sweepOrigin = new THREE.Vector3()
  private readonly sweepDir = new THREE.Vector3()

  constructor(
    private readonly scene: THREE.Scene,
    private readonly build: BuildSystem,
  ) {
    const { materials } = this
    this.blueprint = new THREE.Mesh(new THREE.BufferGeometry(), materials.blueprint)
    this.blueprintEdges = new THREE.LineSegments(new THREE.BufferGeometry(), materials.edge)
    this.hover = new THREE.Mesh(this.tileGeometry, materials.hover)
    this.hover.matrixAutoUpdate = false
    this.blueprint.renderOrder = this.blueprintEdges.renderOrder = RENDER_ORDER.blueprint
    this.hover.renderOrder = RENDER_ORDER.hover
    this.overlay.add(this.blueprint, this.blueprintEdges, this.tiles, this.hover)
    this.overlay.visible = false
    scene.add(this.overlay)
  }

  get active() {
    return this.session !== null
  }

  /** Le dessin en cours peut-il être validé ? */
  get valid() {
    return this.session !== null && this.session.gesture.code !== null
  }

  /** Type de la pièce en cours d'édition. */
  get pieceType() {
    return this.session?.spec.type ?? null
  }

  /** Clé de la pièce en cours d'édition. */
  get pieceKey() {
    return this.session?.spec.key ?? null
  }

  /** Entre en édition sur une pièce, visée dans l'axe `dir`. */
  begin({ spec, edit }: PieceView, origin: THREE.Vector3, dir: THREE.Vector3) {
    this.end()
    const surface = editSurface(spec)
    this.session = { spec, surface, initial: edit, gesture: createGesture(spec, edit), hovered: null, drawing: false }
    this.lastOrigin.copy(origin)
    this.lastDir.copy(dir)
    this.build.setHidden(spec.key, true)
    this.buildGrid(spec, surface)
    this.refreshTiles(this.session)
    this.refreshShape(this.session)
    this.overlay.visible = true
  }

  /**
   * Met à jour la tuile visée et le dessin.
   * @param pressed clic enfoncé à ce tick : commence un nouveau geste
   * @param held clic maintenu ; le geste commence au premier point touché sur la grille
   */
  update(origin: THREE.Vector3, dir: THREE.Vector3, maxDistance: number, pressed: boolean, held: boolean): EditStep {
    const session = this.session
    if (!session) return null
    const { gesture, surface, spec } = session
    if (pressed) session.drawing = false

    let changed = false
    // Un clic part de la visée actuelle ; un glissé balaie tout le geste depuis le tick précédent.
    for (let step = pressed ? SWEEP_STEPS : 1; step <= SWEEP_STEPS; step++) {
      const t = step / SWEEP_STEPS
      this.sweepOrigin.lerpVectors(this.lastOrigin, origin, t)
      this.sweepDir.lerpVectors(this.lastDir, dir, t).normalize()
      const { hit } = this
      if (!pickSurface(surface, this.sweepOrigin, this.sweepDir, maxDistance, hit)) {
        session.hovered = null
        continue
      }
      const tile = tileAt(editGrid(spec.type), hit.s, hit.t)
      session.hovered = tile
      if (tile === null || (!pressed && !held && !session.drawing)) continue
      changed = (session.drawing ? gesture.drag(tile) : gesture.press(tile)) || changed
      session.drawing = true
    }
    this.lastOrigin.copy(origin)
    this.lastDir.copy(dir)

    const released = !held && session.drawing
    if (!held) session.drawing = false
    this.refreshTiles(session)
    if (changed) this.refreshShape(session)
    return released ? 'released' : changed ? 'changed' : null
  }

  /** Efface tout le dessin : la pièce redevient entière (à valider ensuite). */
  reset() {
    const { session } = this
    if (!session) return
    session.gesture.reset()
    session.drawing = false
    this.refreshTiles(session)
    this.refreshShape(session)
  }

  /** Tourne un escalier d'un quart de tour. Renvoie `false` si la pièce ne s'oriente pas. */
  rotate() {
    const { session } = this
    if (!session?.gesture.rotate()) return false
    this.refreshTiles(session)
    this.refreshShape(session)
    return true
  }

  /** Quitte le mode édition. Renvoie l'édition à appliquer, ou `null` si rien ne change. */
  confirm(): EditResult | null {
    const { session } = this
    this.end()
    if (!session) return null
    const edit = session.gesture.code
    return edit === null || edit === session.initial ? null : { key: session.spec.key, edit }
  }

  /** Quitte le mode édition sans rien changer. */
  cancel() {
    this.end()
  }

  dispose() {
    this.end()
    this.scene.remove(this.overlay)
    this.tileGeometry.dispose()
    this.chevronGeometry.dispose()
    for (const material of Object.values(this.materials)) material.dispose()
    for (const material of Object.values(this.tileMaterials)) {
      material.map?.dispose()
      material.dispose()
    }
  }

  private end() {
    if (!this.session) return
    this.build.setHidden(this.session.spec.key, false)
    this.session = null
    this.tiles.clear()
    this.views = []
    this.overlay.visible = false
  }

  /** Cases de la grille, posées sur le plan de dessin. */
  private buildGrid(spec: PieceSpec, { origin, u, v }: EditSurface) {
    const { cols, rows, colEdges, rowEdges, hole } = editGrid(spec.type)
    const start = new THREE.Vector3().copy(origin)
    const across = new THREE.Vector3().copy(u)
    const along = new THREE.Vector3().copy(v)
    const [width, height] = [across.length(), along.length()]
    across.normalize()
    along.normalize()
    const normal = new THREE.Vector3().crossVectors(across, along)

    this.tiles.clear()
    this.views = []
    for (let tile = 0; tile < cols * rows; tile++) {
      if (tile === hole) continue
      const [col, row] = [tile % cols, Math.floor(tile / cols)]
      const [s0, s1] = [colEdges[col]! * width, colEdges[col + 1]! * width]
      const [t0, t1] = [rowEdges[row]! * height, rowEdges[row + 1]! * height]
      const side = hole !== null && (col === 1 || row === 1)
      // Les petites cases d'une rampe restent carrées, au milieu de leur côté.
      const [w, h] = side ? [Math.min(s1 - s0, t1 - t0), Math.min(s1 - s0, t1 - t0)] : [s1 - s0, t1 - t0]
      const mesh = new THREE.Mesh(this.tileGeometry, this.tileMaterials.kept)
      mesh.matrixAutoUpdate = false
      mesh.matrix.makeBasis(across.clone().multiplyScalar(w - TILE_GAP), along.clone().multiplyScalar(h - TILE_GAP), normal)
      const center = start.clone().addScaledVector(across, (s0 + s1) / 2).addScaledVector(along, (t0 + t1) / 2)
      mesh.matrix.setPosition(center)
      mesh.renderOrder = RENDER_ORDER.tiles
      this.tiles.add(mesh)

      let chevron: THREE.Mesh | null = null
      if (side) {
        chevron = new THREE.Mesh(this.chevronGeometry, this.materials.chevron)
        chevron.matrixAutoUpdate = false
        chevron.renderOrder = RENDER_ORDER.chevrons
        chevron.position.copy(center).y += 2 * LAYER_GAP
        chevron.scale.setScalar((w - TILE_GAP) * CHEVRON_FILL)
        this.tiles.add(chevron)
      }
      this.views.push({ tile, mesh, chevron })
    }
  }

  private refreshTiles({ spec, gesture, hovered, drawing }: Session) {
    const ramp = spec.type === 'ramp'
    // Un trajet d'escalier en cours de tracé n'est pas une erreur.
    const invalid = gesture.code === null && !(ramp && drawing)
    this.hover.visible = false
    for (const { tile, mesh, chevron } of this.views) {
      const selected = gesture.isSelected(tile)
      let look: EditTileLook = selected ? 'removed' : 'kept'
      // Pour une rampe, on dessine le trajet : c'est lui qui est bleu.
      if (ramp) look = selected ? 'kept' : chevron ? 'idle' : 'removed'
      mesh.material = this.tileMaterials[selected && invalid ? 'invalid' : look]
      if (chevron) placeChevron(chevron, gesture.arrowAt(tile))
      if (tile !== hovered) continue
      this.hover.visible = true
      this.hover.matrix.copy(mesh.matrix)
      this.hover.matrixWorldNeedsUpdate = true
    }
  }

  /** Montre la forme obtenue ; tant que le dessin est incomplet, la pièce d'origine. */
  private refreshShape({ spec, gesture, initial }: Session) {
    const edit = gesture.code ?? (spec.type === 'ramp' ? initial : NO_EDIT)
    const { solid, edges } = this.build.blueprintOf(spec, edit)
    this.blueprint.geometry = solid
    this.blueprintEdges.geometry = edges
    this.blueprint.position.set(spec.x, spec.y, spec.z)
    this.blueprintEdges.position.copy(this.blueprint.position)
  }
}

/** Couche un chevron sur sa case, pointé dans le sens de la montée. `null` le masque. */
function placeChevron(chevron: THREE.Mesh, dir: Dir | null) {
  chevron.visible = dir !== null
  if (dir === null) return
  const [fx, fz] = DIR_VEC[dir]
  const [rx, rz] = rightOf(dir)
  const size = chevron.scale.x
  chevron.matrix.set(
    rx * size, fx * size, 0, chevron.position.x,
    0, 0, 1, chevron.position.y,
    rz * size, fz * size, 0, chevron.position.z,
    0, 0, 0, 1,
  )
  chevron.matrixWorldNeedsUpdate = true
}

/** Chevron plat dans un carré d'un mètre, pointe vers +Y. */
function createChevronGeometry() {
  const shape = new THREE.Shape()
  shape.moveTo(0, 0.36)
  shape.lineTo(0.5, -0.14)
  shape.lineTo(0.36, -0.32)
  shape.lineTo(0, 0.04)
  shape.lineTo(-0.36, -0.32)
  shape.lineTo(-0.5, -0.14)
  shape.closePath()
  return new THREE.ShapeGeometry(shape)
}

function tileMaterial(look: EditTileLook) {
  return new THREE.MeshBasicMaterial({
    map: createEditTileTexture(look), transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
  })
}

function flatMaterial(options: { readonly color: string, readonly opacity: number }) {
  return new THREE.MeshBasicMaterial({ ...options, transparent: true, depthWrite: false, side: THREE.DoubleSide })
}
