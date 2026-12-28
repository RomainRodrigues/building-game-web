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
  /** Édition dessinée, ou `null` si elle n'est pas permise (ou pas encore finie). */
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

/**
 * Tuiles d'une rampe, dans le sens horaire (vu de dessus). Les coins ont un rang pair, les
 * milieux de côté un rang impair :
 *
 *     0 1 2
 *     3   5
 *     6 7 8
 */
const RING = [0, 1, 2, 5, 8, 7, 6, 3] as const
/** Côté de la case où se trouve chaque milieu. */
const SIDE_DIR: Readonly<Record<number, Dir>> = { 1: 0, 3: 1, 7: 2, 5: 3 }
/** Un U fait trois côtés : au-delà, le trajet se refermerait sur lui-même. */
const MAX_TRAIL = RING.length - 1

const isSide = (tile: number) => SIDE_DIR[tile] !== undefined
const ringIndex = (tile: number) => RING.indexOf(tile as (typeof RING)[number])
const opposite = (dir: Dir) => ((dir + 2) % 4) as Dir
/** Quart de case sous une tuile de coin, et inversement. */
const quarterOf = (corner: number) => (corner >= 6 ? 2 : 0) + (corner % 3 === 2 ? 1 : 0)
const cornerOf = (quarter: number) => (quarter >> 1) * 6 + (quarter % 2) * 2
/** Tuile du milieu du côté tourné vers `dir`. */
const sideOf = (dir: Dir) => ([1, 3, 7, 5] as const)[dir]
/** Tuile entre deux coins voisins. */
const between = (from: number, to: number) => (cornerOf(from) + cornerOf(to)) / 2

/**
 * Rampe : on trace le trajet, du bas vers le haut, sur l'anneau de huit tuiles.
 *  - d'un milieu de côté vers un autre (en face, ou voisin en diagonale) : escalier pleine
 *    largeur, du côté de départ vers le côté opposé ;
 *  - depuis un coin : 3 tuiles = demi-escalier, 5 = L, 7 = U. Revenir en arrière
 *    raccourcit le trajet ;
 *  - tuile par tuile, au clic : chaque clic prolonge le trajet s'il le touche.
 */
class RampGesture implements EditGesture {
  private route: RampRoute
  /** Tuiles parcourues, même si le trajet est incomplet ; vide si rien n'est dessiné. */
  private trail: number[] = []
  /** Le dernier clic a prolongé un trajet : s'il devient un glissé, il en commence un autre. */
  private extended = false

  constructor(private readonly spec: PieceSpec, initial: EditCode) {
    this.route = decodeRampRoute(spec, initial)
  }

  get code() {
    const route = this.drawnRoute()
    return route && encodeRampRoute(this.spec, route)
  }

  press(tile: number) {
    this.extended = this.trail.length > 0 && !this.trail.includes(tile) && this.walkTo(tile)
    if (!this.extended) this.trail = [tile]
    return true
  }

  drag(tile: number) {
    if (tile === this.trail.at(-1)) return false
    if (this.extended) this.trail = [this.trail.at(-1)!]
    this.extended = false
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
    const i = this.trail.indexOf(tile)
    if (i < 0) return null
    if (i === 0) return opposite(SIDE_DIR[tile]!)
    // Trajet en cours : on s'éloigne du coin précédent, vers l'autre coin du même côté.
    const previous = this.trail[i - 1]!
    return stepDir(quarterOf(previous), quarterOf(2 * tile - previous))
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

  /** Escalier dessiné, ou `null` tant que le trajet est incomplet. */
  private drawnRoute(): RampRoute | null {
    const { trail } = this
    const [start] = trail
    if (start === undefined) return this.route
    if (isSide(start)) return trail.length > 1 ? { kind: 'full', dir: opposite(SIDE_DIR[start]!) } : null
    const complete = trail.length > 2 && !isSide(trail.at(-1)!)
    return complete ? { kind: 'narrow', path: trail.filter((tile) => !isSide(tile)).map(quarterOf) } : null
  }

  private walkTo(tile: number) {
    const { trail } = this
    const start = trail[0]!
    const last = trail.at(-1)!
    if (isSide(start)) {
      // Seuls le départ et l'arrivée comptent : traverser un coin ne change rien.
      if (!isSide(tile) || tile === last) return false
      trail.length = 1
      if (tile !== start) trail.push(tile)
      return true
    }
    const visited = trail.indexOf(tile)
    if (visited >= 0) {
      // Un U qui revient sur son départ ne s'efface pas.
      if (visited === 0 && trail.length === MAX_TRAIL) return false
      trail.length = visited + 1
      return true
    }
    if (trail.length >= MAX_TRAIL) return false
    const from = ringIndex(last)
    const ahead = (ringIndex(tile) - from + RING.length) % RING.length
    const turn = ahead <= 2 ? 1 : RING.length - 1
    const distance = Math.min(ahead, RING.length - ahead)
    // Un geste rapide peut couper un coin : la tuile sautée est ajoutée.
    if (distance > 2) return false
    if (distance === 2) {
      const skipped = RING[(from + turn) % RING.length]!
      if (trail.includes(skipped)) return false
      trail.push(skipped)
    }
    trail.push(tile)
    return true
  }
}
