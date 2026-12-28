/**
 * Forme solide d'une pièce, éditée ou non : logique PURE. Collisions, plan bleu et modèle
 * détaillé partent tous de ces volumes convexes, ils ne peuvent donc pas diverger.
 *
 * Repère : axes du monde, origine au centre de la pièce (`spec.x/y/z`).
 */
import { CONFIG } from '../config'
import { DIR_VEC, type Dir, type PieceSpec, type Vec3 } from './BuildGrid'
import {
  decodeRampRoute,
  hasTile,
  NO_EDIT,
  quarterCenter,
  rightOf,
  stepDir,
  wallShape,
  type EditCode,
  type WallShape,
} from './Edit'

export interface BoxShape {
  readonly kind: 'box'
  readonly center: Vec3
  readonly size: Vec3
  /** Inclinaison autour de X, puis orientation autour de Y. */
  readonly pitch: number
  readonly yaw: number
}

/** Polygone convexe épaissi selon le vecteur `extrude`. */
export interface PrismShape {
  readonly kind: 'prism'
  readonly face: readonly Vec3[]
  readonly extrude: Vec3
}

export type PieceShape = BoxShape | PrismShape

/** Point du plan d'une pièce, en mètres : `p` selon les colonnes, `q` selon les lignes. */
export type PlanPoint = readonly [p: number, q: number]
/** Polygone convexe, dans le sens trigonométrique du repère (p, q). */
export type PlanPolygon = readonly PlanPoint[]

/** Rectangle du plan d'une pièce (m, depuis son centre). */
export interface PlanRect {
  readonly left: number
  readonly right: number
  readonly bottom: number
  readonly top: number
}

const T = CONFIG.build.tile
const H = CONFIG.build.height
const TH = CONFIG.build.thickness
const RAIL_HEIGHT = CONFIG.build.railHeight
const RAIL_THICKNESS = CONFIG.build.railThickness

/** Volumes solides d'une pièce, sans le battant d'une éventuelle porte (`doorLeaf`). */
export function pieceShapes(spec: PieceSpec, edit: EditCode): PieceShape[] {
  const rails = pieceRails(spec, edit).map(railShape)
  switch (spec.type) {
    case 'ramp': return [...rampParts(spec, edit).map(rampPartShape), ...rails]
    case 'roof': return roofPanes(spec, edit).map((face) => ({ kind: 'prism', face, extrude: { x: 0, y: -TH, z: 0 } }))
    default:
      if (edit === NO_EDIT) return [box({ x: 0, y: 0, z: 0 }, { x: spec.sx, y: spec.sy, z: spec.sz })]
      return [...panelRegion(spec, edit).map((polygon) => panelShape(spec, polygon)), ...rails]
  }
}

function box(center: Vec3, size: Vec3, pitch = 0, yaw = 0): BoxShape {
  return { kind: 'box', center, size, pitch, yaw }
}

// ---------------------------------------------------------------- mur et sol

/** Dimensions (p, q) du plan d'un mur ou d'un sol. */
export function panelSize(spec: PieceSpec): PlanPoint {
  return spec.type === 'wall' ? [T, H] : [T, T]
}

/** Un mur est-il parallèle à l'axe X ? Sinon il est parallèle à Z. */
export function isAlongX(spec: PieceSpec) {
  return spec.sx > spec.sz
}

/** Place un point du plan d'un mur ou d'un sol, à la distance `h` de son plan médian. */
export function panelPoint(spec: PieceSpec, [p, q]: PlanPoint, h: number): Vec3 {
  if (spec.type === 'floor') return { x: p, y: h, z: q }
  return isAlongX(spec) ? { x: p, y: q, z: h } : { x: h, y: q, z: p }
}

/** Partie pleine d'un mur ou d'un sol, en polygones convexes centrés sur la pièce. */
export function panelRegion(spec: PieceSpec, edit: EditCode): PlanPolygon[] {
  if (spec.type === 'floor') return floorRegion(edit)
  return wallRegion(edit === NO_EDIT ? null : wallShape(edit))
}

function panelShape(spec: PieceSpec, polygon: PlanPolygon): PrismShape {
  return {
    kind: 'prism',
    face: polygon.map((point) => panelPoint(spec, point, -TH / 2)),
    extrude: panelPoint(spec, [0, 0], TH),
  }
}

// ---------------------------------------------------------------- mur

/*
 * Mesures des murs, en fraction de leur largeur ou de leur hauteur. La grille dit QUELLE
 * forme on veut ; la forme obtenue, elle, ne suit pas les tuiles au centimètre.
 */
const HALF_HEIGHT = 0.5
const LOW_HEIGHT = 0.27
const HALF_WIDTH = 0.53
const NARROW_WIDTH = 0.24
/** Fenêtres : [gauche, droite] de chaque colonne, puis bas et haut. */
const WINDOW_SPANS = [[0.13, 0.38], [0.32, 0.68], [0.62, 0.87]] as const
const WINDOW_BOTTOM = 0.27
const WINDOW_TOP = 0.66
/** Portes : centre de chaque colonne. */
const DOOR_CENTERS = [0.25, 0.5, 0.75] as const
const DOOR_WIDTH = 0.28
const DOOR_HEIGHT = 0.56
/** Linteau et montants d'une porte qui dépasse d'un mur à mi-hauteur. */
const DOOR_POST = 0.03
const ARCH_PILLAR = 0.11
const HALF_ARCH_PILLAR = 0.22
/** Naissance et sommet de l'arrondi. */
const ARCH_SPRING = 0.42
const ARCH_TOP = 0.86
const HALF_ARCH_SPRING = 0.36
const HALF_ARCH_TOP = 0.93
/** Facettes d'un quart d'arrondi. */
const ARC_FACETS = 5

const wallP = (fraction: number) => (fraction - 0.5) * T
const wallQ = (fraction: number) => (fraction - 0.5) * H
const wallRect = (left: number, right: number, bottom: number, top: number): PlanRect =>
  ({ left: wallP(left), right: wallP(right), bottom: wallQ(bottom), top: wallQ(top) })

function wallRegion(shape: WallShape | null): PlanPolygon[] {
  if (!shape) return [rectPolygon(wallRect(0, 1, 0, 1))]
  switch (shape.kind) {
    case 'pierced': {
      const holes = shape.windows.map(windowRect)
      if (shape.door === null) return pierce(wallRect(0, 1, 0, 1), holes)
      const door = doorRect(shape.door)
      const wall = pierce(wallRect(0, 1, 0, shape.half ? HALF_HEIGHT : 1), [...holes, door])
      // Le cadre d'une porte dépasse d'un mur à mi-hauteur.
      return shape.half ? [...wall, ...doorHead(door)] : wall
    }
    case 'block': {
      const width = { full: 1, half: HALF_WIDTH, narrow: NARROW_WIDTH }[shape.width]
      const height = { full: 1, half: HALF_HEIGHT, low: LOW_HEIGHT }[shape.height]
      return [rectPolygon(shape.col === 0 ? wallRect(0, width, 0, height) : wallRect(1 - width, 1, 0, height))]
    }
    case 'triangle': {
      const corners: PlanPoint[] = [[wallP(0), wallQ(0)], [wallP(1), wallQ(0)], [wallP(1), wallQ(1)], [wallP(0), wallQ(1)]]
      const removed = shape.row === 0 ? (shape.col === 0 ? 0 : 1) : (shape.col === 0 ? 3 : 2)
      return [corners.filter((_, i) => i !== removed)]
    }
    case 'arch': return [0, 2].flatMap((col) => archHalf(col === 0, ARCH_PILLAR, 0.5, ARCH_SPRING, ARCH_TOP))
    case 'halfArch': return archHalf(shape.col === 0, HALF_ARCH_PILLAR, 1, HALF_ARCH_SPRING, HALF_ARCH_TOP)
  }
}

export function windowRect(col: number): PlanRect {
  const [left, right] = WINDOW_SPANS[col]!
  return wallRect(left, right, WINDOW_BOTTOM, WINDOW_TOP)
}

export function doorRect(col: number): PlanRect {
  const center = DOOR_CENTERS[col]!
  return wallRect(center - DOOR_WIDTH / 2, center + DOOR_WIDTH / 2, 0, DOOR_HEIGHT)
}

/** Linteau et haut des montants, au-dessus d'un mur à mi-hauteur. */
function doorHead({ left, right, top }: PlanRect): PlanPolygon[] {
  const post = DOOR_POST * T
  const from = wallQ(HALF_HEIGHT)
  return [
    { left: left - post, right: left, bottom: from, top: top + post },
    { left: right, right: right + post, bottom: from, top: top + post },
    { left, right, bottom: top, top: top + post },
  ].map(rectPolygon)
}

/** Pilier puis quart d'ellipse jusqu'à `reach` (fractions depuis le côté du pilier). */
function archHalf(leftSide: boolean, pillar: number, reach: number, spring: number, top: number): PlanPolygon[] {
  const at = (fraction: number, height: number): PlanPoint => [wallP(leftSide ? fraction : 1 - fraction), wallQ(height)]
  const polygons: PlanPolygon[] = [[at(0, 0), at(pillar, 0), at(pillar, 1), at(0, 1)]]
  const arc = Array.from({ length: ARC_FACETS + 1 }, (_, i) => {
    const angle = (i / ARC_FACETS) * (Math.PI / 2)
    return [reach - (reach - pillar) * Math.cos(angle), spring + (top - spring) * Math.sin(angle)] as const
  })
  for (let i = 0; i < ARC_FACETS; i++) {
    const [from, to] = [arc[i]!, arc[i + 1]!]
    polygons.push([at(...from), at(...to), at(to[0], 1), at(from[0], 1)])
  }
  return leftSide ? polygons : polygons.map((polygon) => [...polygon].reverse())
}

function rectPolygon({ left, right, bottom, top }: PlanRect): PlanPolygon {
  return [[left, bottom], [right, bottom], [right, top], [left, top]]
}

/** Rectangle percé de trous rectangulaires, découpé en colonnes. */
function pierce(outer: PlanRect, holes: readonly PlanRect[]): PlanPolygon[] {
  const edges = [...new Set([outer.left, outer.right, ...holes.flatMap(({ left, right }) => [left, right])])].sort((a, b) => a - b)
  const polygons: PlanPolygon[] = []
  for (let i = 0; i < edges.length - 1; i++) {
    const [left, right] = [edges[i]!, edges[i + 1]!]
    let { bottom } = outer
    const above = holes.filter((hole) => hole.left < right && hole.right > left).sort((a, b) => a.bottom - b.bottom)
    for (const hole of above) {
      if (hole.bottom > bottom) polygons.push(rectPolygon({ left, right, bottom, top: hole.bottom }))
      bottom = hole.top
    }
    if (outer.top > bottom) polygons.push(rectPolygon({ left, right, bottom, top: outer.top }))
  }
  return polygons
}

/** Ouvertures rectangulaires d'un mur, à encadrer. */
export function wallOpenings(edit: EditCode): PlanRect[] {
  const shape = wallShape(edit)
  if (shape?.kind !== 'pierced') return []
  return [...shape.windows.map(windowRect), ...(shape.door === null ? [] : [doorRect(shape.door)])]
}

// ---------------------------------------------------------------- porte

/** Position du battant : fermé, ou ouvert du côté positif ou négatif de l'axe du mur. */
export type DoorState = 'closed' | 'positive' | 'negative'

/** Battant d'une porte : charnière et dimensions, dans le plan du mur. */
export interface DoorLeaf {
  readonly hinge: PlanPoint
  readonly width: number
  readonly height: number
}

/** Le battant est plus mince que le mur, et un peu plus petit que l'ouverture. */
const LEAF_THICKNESS = 0.1
const LEAF_GAP = 0.03

export function doorLeaf(col: number): DoorLeaf {
  const { left, right, bottom, top } = doorRect(col)
  return { hinge: [left + LEAF_GAP, bottom + LEAF_GAP], width: right - left - 2 * LEAF_GAP, height: top - bottom - 2 * LEAF_GAP }
}

/** Rotation du battant autour de Y pour une position donnée. */
export function doorAngle(spec: PieceSpec, state: DoorState) {
  if (state === 'closed') return 0
  return (state === 'positive' ? 1 : -1) * (isAlongX(spec) ? -1 : 1) * (Math.PI / 2)
}

/** Volume du battant. Ouvert, il est perpendiculaire au mur. */
export function doorLeafShape(spec: PieceSpec, col: number, state: DoorState): BoxShape {
  const { hinge: [p, q], width, height } = doorLeaf(col)
  if (state === 'closed') {
    return box(panelPoint(spec, [p + width / 2, q + height / 2], 0), panelPoint(spec, [width, height], LEAF_THICKNESS))
  }
  const side = state === 'positive' ? 1 : -1
  const size = panelPoint(spec, [LEAF_THICKNESS, height], width)
  return box(panelPoint(spec, [p, q + height / 2], (side * width) / 2), size)
}

// ---------------------------------------------------------------- sol

/** Facettes de l'arrondi d'un quart de sol. */
const QUARTER_FACETS = 6
const HALF_T = T / 2

/** Centre (en signes) de chaque tuile d'un sol ou coin d'un toit. */
const quarterSigns = (tile: number) => [tile % 2 === 0 ? -1 : 1, tile < 2 ? -1 : 1] as const

type FloorShape
  = | { readonly kind: 'tiles', readonly kept: readonly number[] }
    | { readonly kind: 'corner', readonly tile: number }
    | { readonly kind: 'bridge', readonly tile: number }

/** Un quart seul est arrondi ; deux quarts opposés se rejoignent en passerelle. */
function floorShape(edit: EditCode): FloorShape {
  const kept = [0, 1, 2, 3].filter((tile) => !hasTile(edit, tile))
  if (kept.length === 1) return { kind: 'corner', tile: kept[0]! }
  if (kept.length === 2 && kept[0]! + kept[1]! === 3) return { kind: 'bridge', tile: kept[0]! }
  return { kind: 'tiles', kept }
}

/** Orientation (rad) des planches d'un sol : une passerelle les pose dans sa longueur. */
export function floorAngle(edit: EditCode) {
  const shape = floorShape(edit)
  if (shape.kind !== 'bridge') return 0
  return shape.tile === 0 ? -Math.PI / 4 : Math.PI / 4
}

function floorRegion(edit: EditCode): PlanPolygon[] {
  const shape = floorShape(edit)
  switch (shape.kind) {
    case 'tiles':
      if (edit === NO_EDIT) return [[[-HALF_T, -HALF_T], [HALF_T, -HALF_T], [HALF_T, HALF_T], [-HALF_T, HALF_T]]]
      return shape.kept.map((tile) => {
        const [sp, sq] = quarterSigns(tile)
        const [left, bottom] = [Math.min(0, sp * HALF_T), Math.min(0, sq * HALF_T)]
        return rectPolygon({ left, right: left + HALF_T, bottom, top: bottom + HALF_T })
      })
    case 'corner': return [counterClockwise([cornerPoint(shape.tile), ...quarterArc(shape.tile)])]
    case 'bridge': return [counterClockwise(bridgeOutline(shape.tile))]
  }
}

const cornerPoint = (tile: number): PlanPoint => {
  const [sp, sq] = quarterSigns(tile)
  return [sp * HALF_T, sq * HALF_T]
}

/** Arrondi d'un quart de sol, centré sur le coin de la case. */
function quarterArc(tile: number): PlanPoint[] {
  const [cp, cq] = cornerPoint(tile)
  return Array.from({ length: QUARTER_FACETS + 1 }, (_, i) => {
    const angle = (i / QUARTER_FACETS) * (Math.PI / 2)
    return [cp - Math.sign(cp) * Math.cos(angle) * HALF_T, cq - Math.sign(cq) * Math.sin(angle) * HALF_T]
  })
}

/** Les deux coins gardés, et les milieux des quatre côtés de la case. */
function bridgeOutline(tile: number): PlanPoint[] {
  const [sp, sq] = quarterSigns(tile)
  const [a, b] = [sp * HALF_T, sq * HALF_T]
  return [[a, b], [0, b], [-a, 0], [-a, -b], [0, -b], [a, 0]]
}

export function counterClockwise(polygon: PlanPolygon): PlanPolygon {
  return area(polygon) >= 0 ? polygon : [...polygon].reverse()
}

/** Marge numérique, pour compter les bords d'un polygone dedans. */
const EPSILON = 1e-6

/** Vrai si un point est dans un polygone convexe, bords compris. */
export function containsPoint(polygon: PlanPolygon, p: number, q: number) {
  return polygon.every(([ap, aq], i) => {
    const [bp, bq] = polygon[(i + 1) % polygon.length]!
    return (bp - ap) * (q - aq) - (bq - aq) * (p - ap) >= -EPSILON
  })
}

/** Aire signée d'un polygone (m²), positive dans le sens trigonométrique. */
export function area(polygon: PlanPolygon) {
  return polygon.reduce((sum, [p, q], i) => {
    const [np, nq] = polygon[(i + 1) % polygon.length]!
    return sum + (p * nq - np * q) / 2
  }, 0)
}

// ---------------------------------------------------------------- rampe

/** Volée de marches ou palier. `center` est sur la ligne médiane, `run` est horizontal. */
export interface RampPart {
  readonly kind: 'flight' | 'landing'
  readonly dir: Dir
  readonly center: Vec3
  readonly width: number
  readonly run: number
  readonly rise: number
}

export function rampParts(spec: PieceSpec, edit: EditCode): RampPart[] {
  const route = decodeRampRoute(spec, edit)
  if (route.kind === 'full') {
    return [{ kind: 'flight', dir: route.dir, center: { x: 0, y: 0, z: 0 }, width: T, run: T, rise: H }]
  }
  const { path } = route
  const centers = path.map((tile) => quarterCenter(tile))
  if (path.length === 2) {
    const [[ax, az], [bx, bz]] = centers as [readonly [number, number], readonly [number, number]]
    const center = { x: ((ax + bx) / 2) * T, y: 0, z: ((az + bz) / 2) * T }
    return [{ kind: 'flight', dir: stepDir(path[0]!, path[1]!)!, center, width: T / 2, run: T, rise: H }]
  }
  // L et U : une demi-volée, un ou deux paliers à mi-hauteur, puis une demi-volée.
  return path.map((tile, i): RampPart => {
    const last = i === path.length - 1
    const landing = i > 0 && !last
    const [x, z] = centers[i]!
    return {
      kind: landing ? 'landing' : 'flight',
      dir: last ? stepDir(path[i - 1]!, tile)! : stepDir(tile, path[i + 1]!)!,
      center: { x: x * T, y: landing ? 0 : last ? H / 4 : -H / 4, z: z * T },
      width: T / 2,
      run: T / 2,
      rise: landing ? 0 : H / 2,
    }
  })
}

function rampPartShape({ dir, center, width, run, rise }: RampPart) {
  return box(center, { x: width, y: TH, z: Math.hypot(run, rise) }, Math.atan2(rise, run), (dir * Math.PI) / 2)
}

// ---------------------------------------------------------------- garde-corps

/** Muret plein au bord d'un vide, de la base `from` à la base `to`. */
export interface Rail {
  readonly from: Vec3
  readonly to: Vec3
}

/** Garde-corps d'une pièce éditée, posés sur sa surface, à l'intérieur de son bord. */
export function pieceRails(spec: PieceSpec, edit: EditCode): Rail[] {
  if (edit === NO_EDIT) return []
  if (spec.type === 'floor') return floorRails(edit)
  return spec.type === 'ramp' ? rampRails(spec, edit) : []
}

function floorRails(edit: EditCode): Rail[] {
  const at = ([x, z]: PlanPoint): Vec3 => ({ x, y: TH / 2, z })
  const rail = (a: PlanPoint, b: PlanPoint): Rail => ({ from: at(a), to: at(b) })
  const inset = RAIL_THICKNESS / 2
  const shape = floorShape(edit)
  if (shape.kind === 'corner') {
    const [cp, cq] = cornerPoint(shape.tile)
    const scale = (HALF_T - inset) / HALF_T
    const arc = quarterArc(shape.tile).map(([p, q]): PlanPoint => [cp + (p - cp) * scale, cq + (q - cq) * scale])
    return arc.slice(1).map((point, i) => rail(arc[i]!, point))
  }
  if (shape.kind === 'bridge') {
    const [, a, b, , c, d] = bridgeOutline(shape.tile)
    const pull = ([p, q]: PlanPoint, [op, oq]: PlanPoint): PlanPoint => {
      const length = Math.hypot(op - p, oq - q)
      return [p + ((op - p) / length) * inset, q + ((oq - q) / length) * inset]
    }
    // Les deux bords sont parallèles : chacun recule vers l'autre.
    return [rail(pull(a!, d!), pull(b!, c!)), rail(pull(c!, b!), pull(d!, a!))]
  }
  // Bord entre une tuile gardée et une tuile retirée.
  return shape.kept.flatMap((tile) => {
    const [sp, sq] = quarterSigns(tile)
    const rails: Rail[] = []
    if (hasTile(edit, tile ^ 1)) rails.push(rail([sp * inset, 0], [sp * inset, sq * HALF_T]))
    if (hasTile(edit, tile ^ 2)) rails.push(rail([0, sq * inset], [sp * HALF_T, sq * inset]))
    return rails
  })
}

/** Côté intérieur des volées étroites, et bord extérieur des paliers d'un U. */
function rampRails(spec: PieceSpec, edit: EditCode): Rail[] {
  const route = decodeRampRoute(spec, edit)
  if (route.kind === 'full') return []
  const { path } = route
  const turnsBack = path.length === 4
  return rampParts(spec, edit).flatMap((part, i): Rail[] => {
    const { center, width, run, rise } = part
    const landing = part.kind === 'landing'
    // Les deux volées d'un U se touchent : la plus haute porte le garde-corps commun.
    if (turnsBack ? i === 0 : landing) return []
    const dir = landing ? stepDir(path[1]!, path[2]!)! : part.dir
    const [fx, fz] = DIR_VEC[dir]
    const [rx, rz] = rightOf(dir)
    // Une volée est protégée vers le milieu de la case, un palier vers l'extérieur.
    const outward = Math.sign(center.x * rx + center.z * rz)
    const across = (landing ? outward : -outward) * (width - RAIL_THICKNESS) / 2
    const end = (along: number): Vec3 => ({
      x: center.x + rx * across + fx * along * run,
      y: center.y + along * rise + TH / 2,
      z: center.z + rz * across + fz * along * run,
    })
    return [{ from: end(-0.5), to: end(0.5) }]
  })
}

/** Muret vertical : parallélogramme épaissi vers l'horizontale. */
function railShape({ from, to }: Rail): PrismShape {
  const [nx, nz] = railNormal({ from, to })
  const half = RAIL_THICKNESS / 2
  const side = ({ x, y, z }: Vec3, up: number): Vec3 => ({ x: x - nx * half, y: y + up, z: z - nz * half })
  return {
    kind: 'prism',
    face: [side(from, 0), side(to, 0), side(to, RAIL_HEIGHT), side(from, RAIL_HEIGHT)],
    extrude: { x: nx * RAIL_THICKNESS, y: 0, z: nz * RAIL_THICKNESS },
  }
}

/** Normale horizontale d'un garde-corps. */
export function railNormal({ from, to }: Rail): PlanPoint {
  const dx = to.x - from.x
  const dz = to.z - from.z
  const length = Math.hypot(dx, dz)
  return [-dz / length, dx / length]
}

// ---------------------------------------------------------------- toit

export type Pane = readonly [Vec3, Vec3, Vec3]

/**
 * Pans d'un toit. Entier : quatre pans autour d'un sommet. Édité : deux pans tendus entre
 * les quatre coins, ceux qui sont sélectionnés montant d'un étage entier.
 */
export function roofPanes(spec: PieceSpec, edit: EditCode): Pane[] {
  const low = -spec.sy / 2
  const corner = (tile: number): Vec3 => {
    const [sx, sz] = quarterSigns(tile)
    return { x: sx * HALF_T, y: hasTile(edit, tile) ? low + H : low, z: sz * HALF_T }
  }
  const [nw, ne, sw, se] = [corner(0), corner(1), corner(2), corner(3)]
  if (edit === NO_EDIT) {
    const top = { x: 0, y: spec.sy / 2, z: 0 }
    return [[nw, ne, top], [ne, se, top], [se, sw, top], [sw, nw, top]]
  }
  // Un coin seul de son côté est sur la diagonale dont les deux bouts diffèrent : le pli part
  // de lui. Deux coins opposés : le pli est l'arête qui les relie, on passe dessous.
  const foldNorthWest = nw.y !== se.y || (ne.y === sw.y && nw.y > ne.y)
  return foldNorthWest ? [[nw, ne, se], [nw, se, sw]] : [[nw, ne, sw], [ne, se, sw]]
}
