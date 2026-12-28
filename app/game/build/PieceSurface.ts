/**
 * Contact entre un personnage et une pièce qui vient d'apparaître ou de changer de forme :
 * logique PURE. Tout dépend de la forme ÉDITÉE, pas de la pièce d'origine.
 */
import { CONFIG } from '../config'
import { DIR_VEC, type PieceSpec, type Vec3 } from './BuildGrid'
import { doorColumn, type EditCode } from './Edit'
import {
  containsPoint,
  doorLeaf,
  isAlongX,
  panelRegion,
  panelSize,
  pieceRails,
  railNormal,
  rampParts,
  roofPanes,
  type DoorLeaf,
  type DoorState,
} from './PieceShapes'

const T = CONFIG.build.tile
const H = CONFIG.build.height
const TH = CONFIG.build.thickness
const { railHeight: RAIL_HEIGHT, railThickness: RAIL_THICKNESS } = CONFIG.build
/** Marge numérique pour un point sur l'arête commune à deux pans ou deux volées. */
const EPSILON = 1e-6

/**
 * Hauteur de la surface praticable d'une pièce au point (x, z), ou `null` si rien n'y
 * porte (hors de la pièce, dans un trou, ou pour un mur).
 */
export function walkableSurfaceY(spec: PieceSpec, edit: EditCode, x: number, z: number): number | null {
  const lx = x - spec.x
  const lz = z - spec.z
  if (Math.abs(lx) > T / 2 || Math.abs(lz) > T / 2) return null
  switch (spec.type) {
    case 'wall': return null
    case 'floor': return panelRegion(spec, edit).some((polygon) => containsPoint(polygon, lx, lz)) ? spec.y + TH / 2 : null
    case 'ramp': return rampSurface(spec, edit, lx, lz)
    case 'roof': return roofSurface(spec, edit, lx, lz)
  }
}

function rampSurface(spec: PieceSpec, edit: EditCode, x: number, z: number) {
  for (const { dir, center, width, run, rise } of rampParts(spec, edit)) {
    const [dx, dz] = DIR_VEC[dir]
    const along = (x - center.x) * dx + (z - center.z) * dz
    const across = (z - center.z) * dx - (x - center.x) * dz
    if (Math.abs(along) > run / 2 + EPSILON || Math.abs(across) > width / 2 + EPSILON) continue
    return spec.y + center.y + (along / run) * rise + TH
  }
  return null
}

function roofSurface(spec: PieceSpec, edit: EditCode, x: number, z: number) {
  for (const [a, b, c] of roofPanes(spec, edit)) {
    // Coordonnées barycentriques, vues de dessus.
    const det = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z)
    const wa = ((b.z - c.z) * (x - c.x) + (c.x - b.x) * (z - c.z)) / det
    const wb = ((c.z - a.z) * (x - c.x) + (a.x - c.x) * (z - c.z)) / det
    const wc = 1 - wa - wb
    if (Math.min(wa, wb, wc) >= -EPSILON) return spec.y + wa * a.y + wb * b.y + wc * c.y
  }
  return null
}

/**
 * Hauteur à laquelle remonter un personnage quand `spec` apparaît, ou `null`.
 *
 * Seule une pièce qui TRAVERSE son corps (surface entre ses pieds et le haut de sa tête)
 * le remonte dessus. Une pièce entièrement au-dessus de lui le laisse libre en dessous.
 */
export function liftHeightAfterPlacing(spec: PieceSpec, edit: EditCode, feet: Vec3, height: number): number | null {
  const surface = walkableSurfaceY(spec, edit, feet.x, feet.z)
  if (surface === null) return null
  return surface > feet.y && surface < feet.y + height ? surface : null
}

/** Déplacement horizontal. */
export interface Push {
  readonly x: number
  readonly z: number
}

/**
 * Déplacement qui sort un personnage d'un mur, d'une porte fermée ou d'un garde-corps
 * apparu à travers lui, du côté où se trouve son centre. `null` s'il ne touche rien.
 */
export function pushOut(
  spec: PieceSpec, edit: EditCode, door: DoorState, feet: Vec3, radius: number, height: number,
): Push | null {
  return spec.type === 'wall' ? wallPush(spec, edit, door, feet, radius, height) : railPush(spec, edit, feet, radius, height)
}

function wallPush(spec: PieceSpec, edit: EditCode, door: DoorState, feet: Vec3, radius: number, height: number): Push | null {
  const alongX = isAlongX(spec)
  const across = alongX ? feet.z - spec.z : feet.x - spec.x
  const beside = alongX ? feet.x - spec.x : feet.z - spec.z
  const bottom = feet.y - spec.y
  const reach = radius + TH / 2
  if (Math.abs(across) >= reach) return null
  if (Math.abs(beside) >= panelSize(spec)[0] / 2 + radius || bottom > H / 2 || bottom + height < -H / 2) return null

  const overlaps = (left: number, right: number, low: number, high: number) =>
    beside + radius > left && beside - radius < right && bottom + height > low && bottom < high
  const column = doorColumn(spec.type, edit)
  const touches = panelRegion(spec, edit).some((polygon) => {
    const p = polygon.map((point) => point[0])
    const q = polygon.map((point) => point[1])
    return overlaps(Math.min(...p), Math.max(...p), Math.min(...q), Math.max(...q))
  }) || (column !== null && door === 'closed' && touchesLeaf(doorLeaf(column), overlaps))
  if (!touches) return null
  const push = (across < 0 ? -1 : 1) * reach - across
  return alongX ? { x: 0, z: push } : { x: push, z: 0 }
}

function touchesLeaf({ hinge: [p, q], width, height }: DoorLeaf, overlaps: (left: number, right: number, low: number, high: number) => boolean) {
  return overlaps(p, p + width, q, q + height)
}

/** Écarte de chaque garde-corps, l'un après l'autre : ils forment une ligne ou un angle. */
function railPush(spec: PieceSpec, edit: EditCode, feet: Vec3, radius: number, height: number): Push | null {
  const reach = radius + RAIL_THICKNESS / 2
  let pushX = 0
  let pushZ = 0
  for (const rail of pieceRails(spec, edit)) {
    const { from, to } = rail
    const x = feet.x + pushX - spec.x - from.x
    const z = feet.z + pushZ - spec.z - from.z
    const [dx, dz] = [to.x - from.x, to.z - from.z]
    const along = clamp01((x * dx + z * dz) / (dx * dx + dz * dz))
    const gapX = x - along * dx
    const gapZ = z - along * dz
    const distance = Math.hypot(gapX, gapZ)
    const base = spec.y + from.y + along * (to.y - from.y)
    if (distance >= reach || feet.y >= base + RAIL_HEIGHT || feet.y + height <= base) continue
    const [nx, nz] = distance > EPSILON ? [gapX / distance, gapZ / distance] : railNormal(rail)
    pushX += nx * (reach - distance)
    pushZ += nz * (reach - distance)
  }
  return pushX === 0 && pushZ === 0 ? null : { x: pushX, z: pushZ }
}

function clamp01(value: number) {
  return Math.min(1, Math.max(0, value))
}
