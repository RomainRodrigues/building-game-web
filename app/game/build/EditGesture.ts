/**
 * Gestes d'édition : logique PURE. Traduit les tuiles parcourues par le réticule en une
 * édition. Les tuiles sont celles de `editGrid`.
 */
import type { Dir, PieceSpec } from './BuildGrid'
import {
  decodeRampRoute,
  encodeRampRoute,
  hasTile,
  isValidEdit,
  NO_EDIT,
  rotateRampRoute,
  stepDir,
  withTile,
  type EditCode,
  type RampRoute,
} from './Edit'

export interface EditGesture {
  /** Édition dessinée, ou `null` si elle n'est pas permise (ou, pour une rampe, pas encore finie). */
  readonly code: EditCode | null
  /** Clic enfoncé sur une tuile. Renvoie `true` si le dessin change (idem `drag`). */
  press(tile: number): boolean
  /** Le réticule passe sur une tuile, clic maintenu. */
  drag(tile: number): boolean
  /** Tuile dessinée : retirée d'un mur ou d'un sol, relevée d'un toit, parcourue d'une rampe. */
  isSelected(tile: number): boolean
  /** Sens de la montée à afficher sur une tuile de rampe. */
  arrowAt(tile: number): Dir | null
  /** Tourne le dessin d'un quart de tour. Sans effet si la pièce ne s'oriente pas. */
  rotate(): boolean
  /** La pièce redevient entière. */
  reset(): void
}

export function createGesture(spec: PieceSpec, initial: EditCode): EditGesture {
  return spec.type === 'ramp' ? new RampGesture(spec, initial) : new TileGesture(spec, initial)
}

/**
 * Mur, sol, toit : on coche des tuiles. La première tuile du geste bascule, les
 * suivantes prennent le même état : repasser dessus ne les décoche pas.
 */
class TileGesture implements EditGesture {
  private paint = true

  constructor(private readonly spec: PieceSpec, private mask: EditCode) {}

  get code() {
    return isValidEdit(this.spec.type, this.mask) ? this.mask : null
  }

  press(tile: number) {
    this.paint = !hasTile(this.mask, tile)
    return this.drag(tile)
  }

  drag(tile: number) {
    const before = this.mask
    this.mask = withTile(before, tile, this.paint)
    return this.mask !== before
  }

  isSelected(tile: number) {
    return hasTile(this.mask, tile)
  }

  arrowAt() {
    return null
  }

  rotate() {
    return false
  }

  reset() {
    this.mask = NO_EDIT
  }
}

/*
 * Tuiles d'une rampe, vues de dessus : quatre coins (grandes) et quatre milieux de côté (petites).
 *
 *     0 1 2
 *     3   5
 *     6 7 8
 */

/** Côté de la case où se trouve chaque milieu. */
const SIDE_DIR: Readonly<Record<number, Dir>> = { 1: 0, 3: 1, 7: 2, 5: 3 }
/** Un U passe par les quatre coins : au-delà, le trajet se refermerait sur lui-même. */
const MAX_CORNERS = 4

const isSide = (tile: number) => SIDE_DIR[tile] !== undefined
const opposite = (dir: Dir) => ((dir + 2) % 4) as Dir
/** Quart de case sous une tuile de coin, et inversement. */
const quarterOf = (corner: number) => (corner >= 6 ? 2 : 0) + (corner % 3 === 2 ? 1 : 0)
const cornerOf = (quarter: number) => (quarter >> 1) * 6 + (quarter % 2) * 2
/** Tuile du milieu du côté tourné vers `dir`. */
const sideOf = (dir: Dir) => ([1, 3, 7, 5] as const)[dir]
/** Tuile entre deux coins voisins. */
const between = (from: number, to: number) => (cornerOf(from) + cornerOf(to)) / 2

/**
 * Rampe : on trace le trajet, du bas vers le haut. La PREMIÈRE tuile décide des autres :
 *  - depuis un milieu de côté, seuls les milieux comptent. En rejoindre un autre (en face, ou
 *    voisin en diagonale) donne un escalier pleine largeur, du côté de départ vers l'opposé ;
 *  - depuis un coin, seuls les coins comptent, et les petites tuiles entre eux suivent :
 *    2 coins = demi-escalier, 3 = L, 4 = U. Le trajet n'est donc jamais coupé entre deux coins.
 *    Revenir en arrière le raccourcit ;
 *  - au clic, chaque coin voisin prolonge le trajet.
 */
class RampGesture implements EditGesture {
  private route: RampRoute
  /** Tuiles choisies, toutes des coins ou toutes des milieux ; vide si rien n'est dessiné. */
  private trail: number[] = []
  /** Clic qui n'a pas commencé de trajet : s'il devient un glissé, c'est lui le départ. */
  private pressed: number | null = null

  constructor(private readonly spec: PieceSpec, initial: EditCode) {
    this.route = decodeRampRoute(spec, initial)
  }

  get code() {
    const route = this.drawnRoute()
    return route && encodeRampRoute(this.spec, route)
  }

  press(tile: number) {
    this.pressed = null
    const corners = this.trail.length > 0 && !isSide(this.trail[0]!)
    if (corners && (isSide(tile) || (!this.trail.includes(tile) && this.walkTo(tile)))) {
      this.pressed = tile
      return !isSide(tile)
    }
    this.trail = [tile]
    return true
  }

  drag(tile: number) {
    const { pressed } = this
    if (tile === (pressed ?? this.trail.at(-1))) return false
    if (pressed !== null) {
      // D'un coin cliqué, on frôle une petite tuile : elle ne compte pas.
      if (isSide(tile) && !isSide(pressed)) return false
      // Une petite tuile cliquée en chemin n'est un départ que si l'on va vers une autre.
      if (isSide(tile) === isSide(pressed)) this.trail = [pressed]
      this.pressed = null
    }
    return this.walkTo(tile)
  }

  isSelected(tile: number) {
    const route = this.drawnRoute()
    if (!route) return this.trail.includes(tile)
    if (route.kind === 'full') return !isSide(tile) || this.arrowAt(tile) !== null
    return route.path.some((quarter, i) =>
      tile === cornerOf(quarter) || (i > 0 && tile === between(route.path[i - 1]!, quarter)))
  }

  arrowAt(tile: number) {
    if (!isSide(tile)) return null
    const route = this.drawnRoute()
    if (route?.kind === 'full') return tile === sideOf(route.dir) || tile === sideOf(opposite(route.dir)) ? route.dir : null
    if (route) {
      const i = route.path.findIndex((quarter, k) => k > 0 && tile === between(route.path[k - 1]!, quarter))
      return i < 0 ? null : stepDir(route.path[i - 1]!, route.path[i]!)
    }
    // Une seule petite tuile : elle indique déjà où l'on va.
    return tile === this.trail[0] ? opposite(SIDE_DIR[tile]!) : null
  }

  rotate() {
    this.route = rotateRampRoute(this.drawnRoute() ?? this.route)
    this.trail = []
    return true
  }

  reset() {
    this.route = { kind: 'full', dir: this.spec.dir }
    this.trail = []
  }

  /** Escalier dessiné, ou `null` tant qu'il n'y a qu'une tuile. */
  private drawnRoute(): RampRoute | null {
    const { trail } = this
    const [start] = trail
    if (start === undefined) return this.route
    if (trail.length === 1) return null
    return isSide(start) ? { kind: 'full', dir: opposite(SIDE_DIR[start]!) } : { kind: 'narrow', path: trail.map(quarterOf) }
  }

  /** Continue le trajet jusqu'à une tuile. Renvoie `false` si elle n'y change rien. */
  private walkTo(tile: number) {
    const { trail } = this
    const start = trail[0]!
    const last = trail.at(-1)!
    if (isSide(tile) !== isSide(start) || tile === last) return false
    if (isSide(start)) {
      trail.length = 1
      if (tile !== start) trail.push(tile)
      return true
    }
    const visited = trail.indexOf(tile)
    if (visited >= 0) {
      // Un U qui revient sur son départ ne s'efface pas.
      if (visited === 0 && trail.length === MAX_CORNERS) return false
      trail.length = visited + 1
      return true
    }
    // On ne traverse pas la case en diagonale.
    if (stepDir(quarterOf(last), quarterOf(tile)) === null) return false
    trail.push(tile)
    return true
  }
}
