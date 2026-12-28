/**
 * Jointures : ce par quoi deux pièces se touchent. Logique PURE.
 *
 *  - arêtes horizontales (bord d'une case, à la hauteur d'un étage) : sols, toits, murs,
 *    bords bas et haut des rampes ;
 *  - poteaux verticaux (coin d'une case, sur un étage) : murs entre eux ;
 *  - diagonales (sur la face verticale d'une frontière, pour un sens de montée) : côtés des
 *    rampes et des toits édités en pente, et mur posé sur cette face.
 *
 * Elles viennent de la forme ÉDITÉE de la pièce, qui garde une jointure tant qu'elle la
 * touche encore, même par un point : un mur coupé à mi-hauteur ne porte plus l'étage du dessus.
 */
import { CONFIG } from '../config'
import { DIR_VEC, type Dir, type PieceSpec } from './BuildGrid'
import { hasTile, NO_EDIT, type EditCode } from './Edit'
import { containsPoint, isAlongX, panelRegion, rampParts, type PlanPolygon } from './PieceShapes'

const T = CONFIG.build.tile
const H = CONFIG.build.height
const ALL_DIRS: readonly Dir[] = [0, 1, 2, 3]
/** Tolérance pour qu'un point soit compté sur un bord (m). */
const CONTACT_TOLERANCE = 1e-3
/** Points d'une diagonale où l'on cherche un contact avec un mur édité. */
const DIAGONAL_SAMPLES = 9
/** Coins (tuiles d'un toit) aux deux bouts de chaque côté : ouest puis est, ou nord puis sud. */
const SIDE_CORNERS: Readonly<Record<Dir, readonly [number, number]>> = { 0: [0, 1], 1: [0, 2], 2: [2, 3], 3: [1, 3] }

/** Indice de la case contenant un centre de pièce. */
const cellIndex = (center: number) => Math.floor(center / T)
/** Indice de frontière pour une coordonnée posée exactement sur une ligne de la grille. */
const boundaryIndex = (coordinate: number) => Math.round(coordinate / T)

/** Arête au bord `side` de la case, à la hauteur de l'étage `level`. */
function edgeJoint(cx: number, level: number, cz: number, side: Dir) {
  return side % 2 === 0 ? `ex:${cx}:${level}:${side === 2 ? cz + 1 : cz}` : `ez:${side === 3 ? cx + 1 : cx}:${level}:${cz}`
}

/** Diagonale sur la face `side` de la case, montant vers `dir`. */
function diagonalJoint(cx: number, level: number, cz: number, side: Dir, dir: Dir) {
  return side % 2 === 0 ? `dz:${side === 2 ? cz + 1 : cz}:${level}:${cx}:${dir}` : `dx:${side === 3 ? cx + 1 : cx}:${level}:${cz}:${dir}`
}

/** Poteau vertical au coin (bx, bz), entre les étages `level` et `level + 1`. */
const postJoint = (bx: number, bz: number, level: number) => `p:${bx}:${bz}:${level}`

/** Jointures occupées par une pièce, selon sa forme éditée. */
export function jointsOf(spec: PieceSpec, edit: EditCode = NO_EDIT): string[] {
  switch (spec.type) {
    case 'wall': return wallJoints(spec, edit)
    case 'floor': return floorJoints(spec, edit)
    case 'ramp': return rampJoints(spec, edit)
    case 'roof': return roofJoints(spec, edit)
  }
}

function wallJoints(spec: PieceSpec, edit: EditCode) {
  const { level } = spec
  const alongX = isAlongX(spec)
  // La case située au sud ou à l'est du mur : il est sur son bord nord ou ouest.
  const cx = alongX ? cellIndex(spec.x) : boundaryIndex(spec.x)
  const cz = alongX ? boundaryIndex(spec.z) : cellIndex(spec.z)
  const side: Dir = alongX ? 0 : 1
  // Sens de montée vers les coordonnées décroissantes, puis croissantes.
  const [falling, rising]: readonly [Dir, Dir] = alongX ? [1, 3] : [0, 2]
  const region = edit === NO_EDIT ? null : panelRegion(spec, edit)
  const joints: string[] = []
  if (touches(region, 1, -H / 2)) joints.push(edgeJoint(cx, level, cz, side))
  if (touches(region, 1, H / 2)) joints.push(edgeJoint(cx, level + 1, cz, side))
  if (touches(region, 0, -T / 2)) joints.push(postJoint(cx, cz, level))
  if (touches(region, 0, T / 2)) joints.push(alongX ? postJoint(cx + 1, cz, level) : postJoint(cx, cz + 1, level))
  // Le mur porte le côté d'une rampe posée contre lui, quel que soit son sens.
  if (crossesDiagonal(region, -1)) joints.push(diagonalJoint(cx, level, cz, side, falling))
  if (crossesDiagonal(region, 1)) joints.push(diagonalJoint(cx, level, cz, side, rising))
  return joints
}

function floorJoints(spec: PieceSpec, edit: EditCode) {
  const region = edit === NO_EDIT ? null : panelRegion(spec, edit)
  return ALL_DIRS
    .filter((side) => {
      const [x, z] = DIR_VEC[side]
      return x === 0 ? touches(region, 1, z * (T / 2)) : touches(region, 0, x * (T / 2))
    })
    .map((side) => edgeJoint(cellIndex(spec.x), spec.level, cellIndex(spec.z), side))
}

function rampJoints(spec: PieceSpec, edit: EditCode) {
  const [cx, cz] = [cellIndex(spec.x), cellIndex(spec.z)]
  const parts = rampParts(spec, edit)
  const joints = [
    edgeJoint(cx, spec.level, cz, opposite(parts[0]!.dir)),
    edgeJoint(cx, spec.level + 1, cz, parts.at(-1)!.dir),
  ]
  // Côtés d'une volée posés contre une face de la case.
  for (const { kind, dir, center, width } of parts) {
    if (kind === 'landing') continue
    for (const side of ALL_DIRS) {
      if (side % 2 === dir % 2) continue
      const [x, z] = DIR_VEC[side]
      if (Math.abs(center.x * x + center.z * z + width / 2 - T / 2) < CONTACT_TOLERANCE) {
        joints.push(diagonalJoint(cx, spec.level, cz, side, dir))
      }
    }
  }
  return joints
}

function roofJoints(spec: PieceSpec, edit: EditCode) {
  const { level } = spec
  const [cx, cz] = [cellIndex(spec.x), cellIndex(spec.z)]
  const joints: string[] = []
  for (const side of ALL_DIRS) {
    const [first, second] = SIDE_CORNERS[side]
    const [firstHigh, secondHigh] = [hasTile(edit, first), hasTile(edit, second)]
    if (!firstHigh || !secondHigh) joints.push(edgeJoint(cx, level, cz, side))
    if (firstHigh || secondHigh) joints.push(edgeJoint(cx, level + 1, cz, side))
    // Un seul bout relevé : ce côté monte comme celui d'une rampe.
    if (firstHigh !== secondHigh) {
      const dir: Dir = side % 2 === 0 ? (secondHigh ? 3 : 1) : (secondHigh ? 2 : 0)
      joints.push(diagonalJoint(cx, level, cz, side, dir))
    }
  }
  return joints
}

const opposite = (dir: Dir) => ((dir + 2) % 4) as Dir

/** Vrai si la région atteint la ligne `axis = value`. `null` : pièce entière. */
function touches(region: readonly PlanPolygon[] | null, axis: 0 | 1, value: number) {
  return region === null || region.some((polygon) => polygon.some((point) => Math.abs(point[axis] - value) < CONTACT_TOLERANCE))
}

/** Vrai si le mur a de la matière sur la diagonale qui monte (1) ou descend (-1) selon `p`. */
function crossesDiagonal(region: readonly PlanPolygon[] | null, slope: 1 | -1) {
  if (region === null) return true
  for (let i = 0; i < DIAGONAL_SAMPLES; i++) {
    const t = (i + 0.5) / DIAGONAL_SAMPLES - 0.5
    if (region.some((polygon) => containsPoint(polygon, t * T, slope * t * H))) return true
  }
  return false
}
