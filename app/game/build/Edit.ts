/**
 * Édition des pièces : logique PURE (ni Three.js ni Rapier). Référence : section 8
 * de `docs/construction.md`.
 *
 * Le résultat d'une édition est un CODE entier, sérialisable, dont le sens dépend de
 * la pièce :
 *  - mur, sol : masque des tuiles RETIRÉES (bit `i` = tuile `i`) ;
 *  - toit : masque des coins RELEVÉS ;
 *  - rampe : trajet de l'escalier (`RampRoute`), numéroté.
 *
 * Une tuile est repérée par `ligne * colonnes + colonne`. Pour un mur, la ligne 0 est
 * en bas. Pour les pièces couvrant une case, les colonnes suivent +X et les lignes +Z,
 * quelle que soit l'orientation de la pièce.
 */
import { DIR_VEC, type Dir, type PieceSpec, type PieceType } from './BuildGrid'

/** Grille de dessin. Les bords des colonnes et des lignes sont en fraction de la pièce. */
export interface EditGrid {
  readonly cols: number
  readonly rows: number
  readonly colEdges: readonly number[]
  readonly rowEdges: readonly number[]
  /** Case sans tuile (le milieu de la grille d'une rampe), ou `null`. */
  readonly hole: number | null
}

export type EditCode = number

/** Forme d'un escalier : pleine largeur, ou étroit le long d'un trajet de quarts de case. */
export type RampRoute
  = | { readonly kind: 'full', readonly dir: Dir }
  /** 2 quarts : demi-escalier. 3 : tournant en L. 4 : demi-tour en U. */
    | { readonly kind: 'narrow', readonly path: readonly number[] }

const THIRDS = [0, 1 / 3, 2 / 3, 1]
const HALVES = [0, 0.5, 1]
/** Rampe : quatre grandes cases aux coins, quatre petites au milieu des côtés. */
const RING_EDGES = [0, 0.38, 0.62, 1]

const EDIT_GRIDS: Readonly<Record<PieceType, EditGrid>> = {
  wall: { cols: 3, rows: 3, colEdges: THIRDS, rowEdges: THIRDS, hole: null },
  floor: { cols: 2, rows: 2, colEdges: HALVES, rowEdges: HALVES, hole: null },
  ramp: { cols: 3, rows: 3, colEdges: RING_EDGES, rowEdges: RING_EDGES, hole: 4 },
  roof: { cols: 2, rows: 2, colEdges: HALVES, rowEdges: HALVES, hole: null },
}

export const NO_EDIT: EditCode = 0

export function editGrid(type: PieceType): EditGrid {
  return EDIT_GRIDS[type]
}

/** Masque de toutes les tuiles d'une grille. */
function fullMask({ cols, rows }: EditGrid): EditCode {
  return (1 << (cols * rows)) - 1
}

/** Tuile contenant un point de la grille, ou `null` dans le trou du milieu. */
export function tileAt({ cols, rows, colEdges, rowEdges, hole }: EditGrid, s: number, t: number): number | null {
  const index = (value: number, edges: readonly number[], count: number) => {
    let i = 0
    while (i < count - 1 && value >= edges[i + 1]!) i++
    return i
  }
  const tile = index(t, rowEdges, rows) * cols + index(s, colEdges, cols)
  return tile === hole ? null : tile
}

export function maskOf(...tiles: readonly number[]): EditCode {
  return tiles.reduce((mask, tile) => mask | (1 << tile), NO_EDIT)
}

export function hasTile(mask: EditCode, tile: number) {
  return (mask & (1 << tile)) !== 0
}

export function withTile(mask: EditCode, tile: number, selected: boolean): EditCode {
  return selected ? mask | (1 << tile) : mask & ~(1 << tile)
}

// ---------------------------------------------------------------- mur

/** Colonne ou ligne d'un côté du mur. */
export type WallSide = 0 | 2

/** Forme d'un mur édité. Ses mesures sont dans `PieceShapes.ts`. */
export type WallShape
  /** Mur entier ou à mi-hauteur, percé de fenêtres et d'une porte (colonnes). */
  = | { readonly kind: 'pierced', readonly windows: readonly number[], readonly door: number | null, readonly half: boolean }
  /** Morceau plein, appuyé contre le côté `col`. */
    | { readonly kind: 'block', readonly width: 'full' | 'half' | 'narrow', readonly height: 'full' | 'half' | 'low', readonly col: WallSide }
  /** Diagonale d'un coin à l'autre ; (`col`, `row`) est le coin retiré. */
    | { readonly kind: 'triangle', readonly col: WallSide, readonly row: WallSide }
    | { readonly kind: 'arch' }
  /** Demi-arche : le pilier est du côté `col`. */
    | { readonly kind: 'halfArch', readonly col: WallSide }

export const WALL_WINDOW = maskOf(4)
export const WALL_DOOR = maskOf(1, 4)

const TOP_ROW = [6, 7, 8]
const SIDES: readonly WallSide[] = [0, 2]

/**
 * SEULES formes permises pour un mur, repérées par leurs tuiles RETIRÉES :
 *
 *     6 7 8
 *     3 4 5
 *     0 1 2
 */
const WALL_SHAPES: ReadonlyMap<EditCode, WallShape> = new Map(wallCatalogue())

function* wallCatalogue(): Generator<readonly [EditCode, WallShape]> {
  const pierced = (windows: readonly number[], door: number | null, half = false): WallShape => ({ kind: 'pierced', windows, door, half })
  // Fenêtre (dans chaque colonne), double fenêtre.
  for (const col of [0, 1, 2]) yield [maskOf(3 + col), pierced([col], null)]
  yield [maskOf(3, 5), pierced([0, 2], null)]
  // Porte (dans chaque colonne), porte à mi-hauteur, porte de côté avec une fenêtre en face.
  for (const col of [0, 1, 2]) {
    yield [maskOf(col, 3 + col), pierced([], col)]
    yield [maskOf(col, 3 + col, ...TOP_ROW), pierced([], col, true)]
  }
  for (const col of SIDES) yield [maskOf(col, 3 + col, 5 - col), pierced([2 - col], col)]
  // Mur à mi-hauteur, mur bas.
  yield [maskOf(...TOP_ROW), { kind: 'block', width: 'full', height: 'half', col: 0 }]
  yield [maskOf(3, 4, 5, ...TOP_ROW), { kind: 'block', width: 'full', height: 'low', col: 0 }]
  for (const col of SIDES) {
    const opposite = 2 - col
    // Petit mur bas, mur étroit, petit mur de côté.
    yield [maskOf(opposite, 3, 4, 5, ...TOP_ROW), { kind: 'block', width: 'half', height: 'low', col }]
    yield [maskOf(1, 4, 7, opposite, 3 + opposite, 6 + opposite), { kind: 'block', width: 'narrow', height: 'full', col }]
    yield [maskOf(1, 4, opposite, 3 + opposite, ...TOP_ROW), { kind: 'block', width: 'half', height: 'half', col }]
    yield [maskOf(1, 4, opposite, 3 + opposite), { kind: 'halfArch', col }]
    // Triangle : un coin et ses deux voisines.
    for (const row of SIDES) yield [maskOf(row * 3 + col, row * 3 + 1, 3 + col), { kind: 'triangle', col, row }]
  }
  yield [maskOf(0, 1, 2, 4), { kind: 'arch' }]
}

/** Forme d'un mur édité, ou `null` si la sélection n'est pas permise. */
export function wallShape(mask: EditCode): WallShape | null {
  return WALL_SHAPES.get(mask) ?? null
}

/** Colonne de la porte d'une pièce, ou `null` si elle n'en a pas. */
export function doorColumn(type: PieceType, edit: EditCode): number | null {
  const shape = type === 'wall' ? wallShape(edit) : null
  return shape?.kind === 'pierced' ? shape.door : null
}

/** Toutes les éditions de mur permises. */
export const WALL_EDITS: readonly EditCode[] = [...WALL_SHAPES.keys()]

// ---------------------------------------------------------------- rampe

/** Quarts de case dans l'ordre où on les parcourt en tournant (vu de dessus, sens horaire). */
const RING = [0, 1, 3, 2] as const
const MIN_PATH = 2
const MAX_PATH = RING.length
const PATHS_PER_TURN = MAX_PATH - MIN_PATH + 1
const FIRST_NARROW_CODE = 5
const RAMP_CODES = FIRST_NARROW_CODE + RING.length * 2 * PATHS_PER_TURN

/** Direction d'un quart de case vers son voisin, ou `null` s'ils ne se touchent pas par un côté. */
export function stepDir(from: number, to: number): Dir | null {
  const dx = (to % 2) - (from % 2)
  const dz = (to >> 1) - (from >> 1)
  if (Math.abs(dx) + Math.abs(dz) !== 1) return null
  return dz === -1 ? 0 : dx === -1 ? 1 : dz === 1 ? 2 : 3
}

/** Code d'un trajet, ou `null` s'il est trop court ou discontinu. */
export function encodeRampRoute(spec: PieceSpec, route: RampRoute): EditCode | null {
  // Revenir à la rampe d'origine, c'est ne plus l'éditer.
  if (route.kind === 'full') return route.dir === spec.dir ? NO_EDIT : 1 + route.dir
  const { path } = route
  if (path.length < MIN_PATH || path.length > MAX_PATH || new Set(path).size !== path.length) return null
  if (path.some((tile, i) => i > 0 && stepDir(path[i - 1]!, tile) === null)) return null
  const start = RING.indexOf(path[0] as 0 | 1 | 2 | 3)
  const clockwise = RING[(start + 1) % RING.length] === path[1]
  return FIRST_NARROW_CODE + (start * 2 + (clockwise ? 0 : 1)) * PATHS_PER_TURN + path.length - MIN_PATH
}

export function decodeRampRoute(spec: PieceSpec, code: EditCode): RampRoute {
  if (code === NO_EDIT) return { kind: 'full', dir: spec.dir }
  if (code < FIRST_NARROW_CODE) return { kind: 'full', dir: (code - 1) as Dir }
  const index = code - FIRST_NARROW_CODE
  const length = (index % PATHS_PER_TURN) + MIN_PATH
  const turn = Math.floor(index / PATHS_PER_TURN)
  const start = turn >> 1
  const step = turn % 2 === 0 ? 1 : RING.length - 1
  return { kind: 'narrow', path: Array.from({ length }, (_, i) => RING[(start + i * step) % RING.length]!) }
}

/** Même trajet, tourné d'un quart de tour (dans le sens des `Dir` croissants). */
export function rotateRampRoute(route: RampRoute): RampRoute {
  if (route.kind === 'full') return { kind: 'full', dir: ((route.dir + 1) % 4) as Dir }
  const path = route.path.map((tile) => RING[(RING.indexOf(tile as 0 | 1 | 2 | 3) + RING.length - 1) % RING.length]!)
  return { kind: 'narrow', path }
}

/** Sens dans lequel on arrive en haut de l'escalier. */
export function rampExitDir(route: RampRoute): Dir {
  if (route.kind === 'full') return route.dir
  return stepDir(route.path.at(-2)!, route.path.at(-1)!)!
}

/** Centre d'un quart de case, relatif au centre de la case, en fraction de la case. */
export function quarterCenter(tile: number): readonly [number, number] {
  return [(tile % 2) / 2 - 0.25, (tile >> 1) / 2 - 0.25]
}

/** Quart de case à droite quand on regarde vers `dir`. */
export function rightOf(dir: Dir): readonly [number, number] {
  const [x, z] = DIR_VEC[dir]
  return [-z, x]
}

// ---------------------------------------------------------------- validité

/** Une édition est-elle permise ? */
export function isValidEdit(type: PieceType, code: EditCode): boolean {
  if (code === NO_EDIT) return true
  if (!Number.isInteger(code) || code < 0) return false
  switch (type) {
    case 'wall': return WALL_SHAPES.has(code)
    case 'ramp': return code < RAMP_CODES
    // Il doit rester au moins un quart de sol, ou un coin de toit en bas.
    default: return code < fullMask(EDIT_GRIDS[type])
  }
}
