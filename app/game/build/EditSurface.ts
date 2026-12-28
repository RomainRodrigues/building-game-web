/**
 * Plan sur lequel on dessine une édition : logique PURE. C'est un parallélogramme du
 * monde, `origin + s * u + t * v`, qui couvre la pièce ENTIÈRE : on vise aussi ses trous.
 */
import { CONFIG } from '../config'
import type { PieceSpec, Vec3 } from './BuildGrid'

export interface EditSurface {
  readonly origin: Vec3
  /** Côté parcouru par les colonnes, puis par les lignes. */
  readonly u: Vec3
  readonly v: Vec3
}

/** Point visé : fractions de la grille et distance à l'œil. */
export interface SurfaceHit {
  s: number
  t: number
  distance: number
}

const T = CONFIG.build.tile
const H = CONFIG.build.height
/** Une grille à plat passe juste au-dessus du sol qui la porte. */
const FLAT_LIFT = 0.14
/** Tolérance (fraction de la grille) pour rattacher un point tout juste au bord. */
const EDGE_TOLERANCE = 0.02
const PARALLEL_EPSILON = 1e-6

/**
 * Un mur se dessine sur sa face. Les autres pièces se dessinent à plat, au bas de leur case,
 * quelle que soit leur forme : la grille ne bouge donc pas d'une édition à l'autre.
 */
export function editSurface(spec: PieceSpec): EditSurface {
  const corner = { x: spec.x - T / 2, z: spec.z - T / 2 }
  if (spec.type !== 'wall') return flatSurface(corner, spec.level * H + FLAT_LIFT)
  const alongX = spec.sx > spec.sz
  return {
    origin: { x: alongX ? corner.x : spec.x, y: spec.y - H / 2, z: alongX ? spec.z : corner.z },
    u: { x: alongX ? T : 0, y: 0, z: alongX ? 0 : T },
    v: { x: 0, y: H, z: 0 },
  }
}

function flatSurface({ x, z }: { readonly x: number, readonly z: number }, y: number): EditSurface {
  return { origin: { x, y, z }, u: { x: T, y: 0, z: 0 }, v: { x: 0, y: 0, z: T } }
}

/** Point du plan touché par un rayon (écrit dans `out`). Renvoie `false` s'il passe à côté. */
export function pickSurface({ origin, u, v }: EditSurface, from: Vec3, dir: Vec3, maxDistance: number, out: SurfaceHit) {
  // Normale du plan : u × v.
  const nx = u.y * v.z - u.z * v.y
  const ny = u.z * v.x - u.x * v.z
  const nz = u.x * v.y - u.y * v.x
  const facing = nx * dir.x + ny * dir.y + nz * dir.z
  if (Math.abs(facing) < PARALLEL_EPSILON) return false
  const ox = origin.x - from.x
  const oy = origin.y - from.y
  const oz = origin.z - from.z
  const distance = (nx * ox + ny * oy + nz * oz) / facing
  if (distance < 0 || distance > maxDistance) return false

  const px = dir.x * distance - ox
  const py = dir.y * distance - oy
  const pz = dir.z * distance - oz
  // Coordonnées de P dans la base (u, v), qui n'est pas forcément orthogonale.
  const uu = u.x * u.x + u.y * u.y + u.z * u.z
  const uv = u.x * v.x + u.y * v.y + u.z * v.z
  const vv = v.x * v.x + v.y * v.y + v.z * v.z
  const pu = px * u.x + py * u.y + pz * u.z
  const pv = px * v.x + py * v.y + pz * v.z
  const det = uu * vv - uv * uv
  const s = (pu * vv - pv * uv) / det
  const t = (pv * uu - pu * uv) / det
  if (s < -EDGE_TOLERANCE || s > 1 + EDGE_TOLERANCE || t < -EDGE_TOLERANCE || t > 1 + EDGE_TOLERANCE) return false
  out.s = s
  out.t = t
  out.distance = distance
  return true
}

/** Pièce éditée, avec son plan de dessin. */
export interface EditedPiece {
  readonly spec: PieceSpec
  readonly surface: EditSurface
}

/**
 * Pièce à éditer dans l'axe du regard. C'est celle qu'on VOIT, à deux exceptions près :
 *  - un mur ou un sol édité se vise aussi à travers ses trous, sinon on ne pourrait pas
 *    refermer une porte en la regardant ;
 *  - un escalier ou un toit édité se vise aussi dans le vide de sa case, mais seulement s'il n'y
 *    a rien d'autre à éditer : le sol qu'on voit à côté de lui passe avant.
 * @param seen Pièce touchée par le regard, si on peut l'éditer.
 * @param edited Pièces éditées qu'on peut rééditer.
 * @param distance Distance libre dans l'axe du regard, limitée à la portée.
 */
export function editTarget<P extends EditedPiece>(
  seen: P | null, edited: readonly P[], from: Vec3, dir: Vec3, distance: number,
): P | null {
  const isPanel = ({ spec }: P) => spec.type === 'wall' || spec.type === 'floor'
  return nearestSurface(edited.filter(isPanel), from, dir, distance)
    ?? seen
    ?? nearestSurface(edited.filter((piece) => !isPanel(piece)), from, dir, distance)
}

function nearestSurface<P extends EditedPiece>(pieces: readonly P[], from: Vec3, dir: Vec3, maxDistance: number): P | null {
  const hit: SurfaceHit = { s: 0, t: 0, distance: maxDistance }
  let nearest: P | null = null
  for (const piece of pieces) {
    // `hit.distance` se rapproche à chaque pièce touchée.
    if (pickSurface(piece.surface, from, dir, hit.distance, hit)) nearest = piece
  }
  return nearest
}
