/**
 * Logique PURE de la grille de construction : aucune dépendance à Three.js ni
 * à Rapier. Elle est testée unitairement et pourra être partagée avec un serveur.
 *
 * Le monde est découpé en cases de `tile` x `tile` mètres et en étages de
 * `height` mètres. Quatre types de pièces :
 *
 *  - floor : dalle horizontale couvrant une case, à la base d'un étage ;
 *  - wall  : mur vertical posé sur une ARÊTE entre deux cases ;
 *  - ramp  : rampe couvrant une case et montant d'un étage ;
 *  - roof  : toit en pyramide couvrant une case, posé au sommet d'un étage.
 *
 * Directions (alignées sur le "yaw" de la caméra) :
 *   0 = nord (-Z), 1 = ouest (-X), 2 = sud (+Z), 3 = est (+X)
 */
import { CONFIG } from '../config'

export type PieceType = 'wall' | 'floor' | 'ramp' | 'roof'
export type Dir = 0 | 1 | 2 | 3

export const PIECE_TYPES: readonly PieceType[] = ['wall', 'floor', 'ramp', 'roof']

/** Description complète (et sérialisable) d'une pièce posée sur la grille. */
export interface PieceSpec {
  type: PieceType
  /**
   * Emplacement occupé (voir `docs/construction.md`) : deux pièces ne peuvent pas
   * partager la même clé. Rampe et toit occupent le même emplacement (le volume
   * de la case), donc ne peuvent pas coexister dans une case à un même étage.
   */
  key: string
  /** Centre de la pièce (repère monde). */
  x: number
  y: number
  z: number
  /** Dimensions de la boîte avant rotation. */
  sx: number
  sy: number
  sz: number
  /** Inclinaison autour de X (rampe), appliquée avant `yaw`. */
  pitch: number
  /** Orientation autour de Y. */
  yaw: number
  level: number
  dir: Dir
}

export interface Vec3 {
  x: number
  y: number
  z: number
}

/** Position et regard du joueur, seules entrées nécessaires au placement d'une pièce. */
export interface BuildAim {
  /** Pieds du joueur. */
  feet: Vec3
  /** Regard horizontal (radians) : donne le côté de la case où l'on construit. */
  yaw: number
  /** Regard vertical (radians, positif vers le haut) : donne l'étage. */
  pitch: number
  /** Distance libre devant les yeux, dans l'axe du réticule (m). */
  clearance: number
  /** Quarts de tour ajoutés au sens de montée d'une rampe (touche de rotation). */
  rotation?: number
}

/** Emplacement voulu, et ce qu'on pose à la place s'il n'a pas d'appui. */
export interface Placement {
  readonly spec: PieceSpec
  /** Replis, par ordre de préférence. */
  readonly fallbacks: readonly PieceSpec[]
  /** Demande un clic : ne se pose pas en rafale. */
  readonly singleClick: boolean
}

/** Recherche d'une pièce existante par sa clé d'emplacement. */
export type PieceLookup = (key: string) => PieceSpec | undefined

const T = CONFIG.build.tile
const H = CONFIG.build.height
const TH = CONFIG.build.thickness
const ROOF_H = CONFIG.build.roofHeight
const QUARTER_TURN = Math.PI / 2
/** Petite marge numérique pour les comparaisons aux lignes de la grille. */
const EPSILON = 1e-6

/** Marge pour qu'un joueur posé sur un sol soit compté à l'étage de ce sol. */
const LEVEL_TOLERANCE = 0.3
/** On ne construit qu'à un étage près autour de celui du joueur. */
const LEVEL_REACH = 1
/** En haut d'une rampe, on reste dans sa case si le bord avant est au moins à cette distance (m). */
const TURN_REACH = T / 2
const EYE_HEIGHT = CONFIG.camera.pivotHeight

/** Vecteur (x, z) unitaire de chaque direction. */
export const DIR_VEC: Readonly<Record<Dir, readonly [number, number]>> = {
  0: [0, -1],
  1: [-1, 0],
  2: [0, 1],
  3: [1, 0],
}

export function yawToDir(yaw: number): Dir {
  const quarter = Math.round(yaw / QUARTER_TURN)
  return (((quarter % 4) + 4) % 4) as Dir
}

export function cellOf(x: number, z: number): [number, number] {
  return [Math.floor(x / T), Math.floor(z / T)]
}

export function levelOf(feetY: number) {
  return Math.floor((feetY + LEVEL_TOLERANCE) / H)
}

/** Emplacement "volume" d'une case à un étage, partagé par les rampes et les toits. */
function volumeKey(cx: number, level: number, cz: number) {
  return `volume:${cx}:${level}:${cz}`
}

export function floorSpec(cx: number, level: number, cz: number): PieceSpec {
  return {
    type: 'floor',
    key: `floor:${cx}:${level}:${cz}`,
    x: cx * T + T / 2,
    y: level * H,
    z: cz * T + T / 2,
    sx: T,
    sy: TH,
    sz: T,
    pitch: 0,
    yaw: 0,
    level,
    dir: 0,
  }
}

/**
 * Mur sur le côté `dir` de la case (cx, cz). Deux cases voisines partagent
 * l'arête, donc la même clé : impossible de doubler un mur.
 */
export function wallSpec(cx: number, level: number, cz: number, dir: Dir): PieceSpec {
  const y = level * H + H / 2
  if (dir === 1 || dir === 3) {
    // Mur perpendiculaire à X, sur la frontière x = bx * T.
    const bx = dir === 1 ? cx : cx + 1
    return {
      type: 'wall',
      key: `wall:x:${bx}:${level}:${cz}`,
      x: bx * T,
      y,
      z: cz * T + T / 2,
      sx: TH,
      sy: H,
      sz: T,
      pitch: 0,
      yaw: 0,
      level,
      dir,
    }
  }
  // Mur perpendiculaire à Z, sur la frontière z = bz * T.
  const bz = dir === 0 ? cz : cz + 1
  return {
    type: 'wall',
    key: `wall:z:${cx}:${level}:${bz}`,
    x: cx * T + T / 2,
    y,
    z: bz * T,
    sx: T,
    sy: H,
    sz: TH,
    pitch: 0,
    yaw: 0,
    level,
    dir,
  }
}

/** Rampe montant vers la direction `dir`. Une seule rampe ou un seul toit par case et par étage. */
export function rampSpec(cx: number, level: number, cz: number, dir: Dir): PieceSpec {
  return {
    type: 'ramp',
    key: volumeKey(cx, level, cz),
    x: cx * T + T / 2,
    y: level * H + H / 2,
    z: cz * T + T / 2,
    sx: T,
    sy: TH,
    sz: Math.hypot(T, H),
    // Inclinée autour de X (monte vers -Z), puis tournée vers `dir`.
    pitch: Math.atan2(H, T),
    yaw: dir * QUARTER_TURN,
    level,
    dir,
  }
}

/**
 * Toit en pyramide sur la case (cx, cz), base à la hauteur de l'étage `level`.
 * Il peut coexister avec un sol dans la même case, mais pas avec une rampe.
 */
export function roofSpec(cx: number, level: number, cz: number): PieceSpec {
  return {
    type: 'roof',
    key: volumeKey(cx, level, cz),
    x: cx * T + T / 2,
    y: level * H + ROOF_H / 2,
    z: cz * T + T / 2,
    sx: T,
    sy: ROOF_H,
    sz: T,
    pitch: 0,
    yaw: 0,
    level,
    dir: 0,
  }
}

/**
 * Choisit l'emplacement de la pièce à poser. Tout part de la CASE DU JOUEUR et de son regard,
 * comme dans les jeux du genre :
 *  - mur : sur le bord avant de sa case. Tourner sur soi-même l'enferme donc dans une boîte,
 *    où qu'il se tienne. Ce mur posé, regarder en diagonale permet de l'élargir ;
 *  - sol, rampe, toit : dans la case de devant, dans celle en DIAGONALE s'il regarde vers un
 *    coin, ou dans la sienne si rien d'autre n'est à portée ;
 *  - étage : celui du joueur, au-dessus en regardant vers le haut. Sur la moitié haute
 *    d'une rampe (ou en sautant dessus), on construit déjà à l'étage suivant ;
 *  - une rampe posée depuis une rampe de même sens la prolonge, dès que le regard passe
 *    par-dessus son sommet.
 *
 * On ne construit jamais deux cases plus loin d'un coup : pour poser la pièce suivante, il faut
 * avancer sur celle qu'on vient de poser.
 */
export function computePlacement(type: PieceType, aim: BuildAim, lookup: PieceLookup): Placement {
  const sight = sightOf(aim)
  switch (type) {
    case 'wall': return placeWall(aim, sight, lookup)
    case 'ramp': return placeRamp(aim, sight, lookup)
    case 'floor': {
      const level = slabLevel(aim, CONFIG.build.upPitch)
      return placement(targetCells(aim, sight, level, lookup).map(([x, z]) => floorSpec(x, level, z)))
    }
    case 'roof': {
      const level = slabLevel(aim, CONFIG.build.roofUpPitch)
      return placement(targetCells(aim, sight, level, lookup).map(([x, z]) => {
        const spec = roofSpec(x, level, z)
        // Une rampe occupe déjà ce volume : le toit se pose au-dessus d'elle.
        return lookup(spec.key)?.type === 'ramp' ? roofSpec(x, level + 1, z) : spec
      }))
    }
  }
}

type Cell = readonly [cx: number, cz: number]

/** Regard du joueur rapporté à sa case. */
interface Sight {
  readonly cell: Cell
  /** Côté regardé, et côté vers lequel le regard s'en écarte. */
  readonly facing: Dir
  readonly side: Dir
  /** Vrai s'il regarde vers le coin entre ces deux côtés. */
  readonly diagonal: boolean
  /** Distances (m) jusqu'aux deux bords, le long de leur axe. */
  readonly edge: number
  readonly sideEdge: number
  /** Part du regard selon chaque axe. */
  readonly forward: number
  readonly lateral: number
}

function sightOf({ feet, yaw, pitch }: BuildAim): Sight {
  const facing = yawToDir(yaw)
  const offset = yaw - Math.round(yaw / QUARTER_TURN) * QUARTER_TURN
  const side = ((facing + (offset > 0 ? 1 : 3)) % 4) as Dir
  const sideEdge = distanceToEdge(feet, side)
  const { diagonalAngle, diagonalLean } = CONFIG.build
  return {
    cell: cellOf(feet.x, feet.z),
    facing,
    side,
    diagonal: Math.abs(offset) > diagonalAngle + (sideEdge / T - 0.5) * diagonalLean,
    edge: distanceToEdge(feet, facing),
    sideEdge,
    forward: Math.cos(pitch) * Math.cos(offset),
    lateral: Math.cos(pitch) * Math.abs(Math.sin(offset)),
  }
}

function placement([spec, ...fallbacks]: readonly PieceSpec[], singleClick = false): Placement {
  return { spec: spec!, fallbacks, singleClick }
}

/**
 * Cases visées par un sol, une rampe ou un toit : la meilleure, puis les replis, de la plus
 * lointaine à celle du joueur. Un mur sur le chemin arrête la visée.
 */
function targetCells(aim: BuildAim, sight: Sight, level: number, lookup: PieceLookup): readonly Cell[] {
  const { cell, facing, side, diagonal, edge, sideEdge, forward, lateral } = sight
  const walled = ([x, z]: Cell, dir: Dir) => lookup(wallSpec(x, level, z, dir).key) !== undefined
  const front = neighbor(cell, facing)
  const beside = neighbor(cell, side)
  // En longeant un côté, le regard le franchit avant le bord avant.
  const sideFirst = sideEdge * forward < edge * lateral

  const near = reachesEdge(aim, sight)
  // Un mur latéral arrête le regard, mais ne ferme pas le passage devant.
  const clear = (sideFirst && walled(cell, side)) || aim.clearance * forward > edge
  const ahead = near && clear && !walled(cell, facing)
  if (!diagonal || !near) return ahead ? [front, cell] : [cell]

  const throughSide = sideFirst && !walled(cell, side) && aim.clearance * lateral > sideEdge
  const corner = neighbor(front, side)
  if (throughSide && !walled(beside, facing)) return [corner, beside, cell]
  if (ahead && !walled(front, side)) return [corner, front, cell]
  return ahead ? [front, cell] : [cell]
}

/** Le bord avant de sa case est-il à portée ? */
function reachesEdge(aim: BuildAim, { edge }: Sight) {
  return CONFIG.build.aimReach * Math.cos(aim.pitch) > edge
}

/** Étage que le regard atteint à l'aplomb du bord avant, ou là où un obstacle l'arrête. */
function levelAtEdge({ feet, pitch, clearance }: BuildAim, { edge, forward }: Sight) {
  const distance = Math.min(clearance, edge / Math.max(forward, EPSILON))
  return Math.floor((feet.y + EYE_HEIGHT + Math.sin(pitch) * distance) / H)
}

function placeWall(aim: BuildAim, sight: Sight, lookup: PieceLookup): Placement {
  const { cell, facing, side, diagonal } = sight
  const level = clampLevel(aim, levelAtEdge(aim, sight))
  const wallAt = ([x, z]: Cell, at: number, dir = facing) => wallSpec(x, at, z, dir)
  const own = wallAt(cell, level)
  // Le mur de devant est déjà là : on l'élargit vers le côté regardé, sauf depuis une boîte.
  if (diagonal && lookup(own.key) && !lookup(wallAt(cell, level, side).key)) {
    return placement([wallAt(neighbor(cell, side), level)], true)
  }
  // Rien pour le porter : le mur du dessous d'abord, qui portera celui-ci.
  return placement(level === 0 ? [own] : [own, wallAt(cell, level - 1)])
}

function placeRamp(aim: BuildAim, sight: Sight, lookup: PieceLookup): Placement {
  const { cell, facing, side, diagonal } = sight
  const dir = ((facing + (aim.rotation ?? 0)) % 4) as Dir
  const playerLevel = levelOf(aim.feet.y)
  const under = lookup(volumeKey(cell[0], playerLevel, cell[1]))
  if (under?.type === 'ramp' && under.dir === dir && dir === facing) {
    // Trop bas sur la rampe, ou regard plus bas que son sommet : c'est encore elle qu'on vise.
    if (!reachesEdge(aim, sight) || levelAtEdge({ ...aim, clearance: Infinity }, sight) <= playerLevel) return placement([under])
    const next = neighbor(cell, facing)
    const cells = diagonal ? [neighbor(next, side), next] : [next]
    return placement(cells.map(([x, z]) => rampSpec(x, playerLevel + 1, z, dir)))
  }
  const level = slabLevel(aim, CONFIG.build.upPitch)
  // En haut d'une rampe, on a tourné : la suivante se pose au-dessus d'elle, pour monter en spirale.
  const climbed = lookup(volumeKey(cell[0], level - 1, cell[1]))
  const turned = climbed?.type === 'ramp' && climbed.dir !== facing && sight.edge > TURN_REACH
  const free = lookup(volumeKey(cell[0], level, cell[1])) === undefined
  const cells = turned && free ? [cell] : targetCells(aim, sight, level, lookup)
  return placement(cells.map(([x, z]) => rampSpec(x, level, z, dir)))
}

function neighbor([cx, cz]: Cell, dir: Dir): Cell {
  const [x, z] = DIR_VEC[dir]
  return [cx + x, cz + z]
}

/** Distance horizontale des pieds au bord `dir` de leur case. */
function distanceToEdge({ x, z }: Vec3, dir: Dir) {
  const [fx, fz] = DIR_VEC[dir]
  const position = fx === 0 ? z : x
  const inCell = position - Math.floor(position / T) * T
  return fx + fz > 0 ? T - inCell : inCell
}

/** Étage d'une pièce posée sur une limite d'étage (sol, base d'un toit, bas d'une rampe). */
function slabLevel(aim: BuildAim, upPitch: number) {
  const { aimReach, downPitch } = CONFIG.build
  const base = Math.round(aim.feet.y / H)
  if (aim.pitch > upPitch) return clampLevel(aim, base + 1)
  // Rien sous le regard, assez bas : on construit à l'étage du dessous.
  return clampLevel(aim, aim.pitch < -downPitch && aim.clearance > aimReach ? base - 1 : base)
}

/** On ne construit jamais sous le terrain, ni à plus d'un étage de celui du joueur. */
function clampLevel({ feet }: BuildAim, level: number) {
  const playerLevel = levelOf(feet.y)
  return clamp(level, Math.max(0, playerLevel - LEVEL_REACH), playerLevel + LEVEL_REACH)
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}
