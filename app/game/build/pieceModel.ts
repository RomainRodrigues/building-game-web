/**
 * Modèle détaillé d'une pièce : planches tordues, briques en relief, tôles rapiécées,
 * marches et charpente. Logique PURE, tirée des mêmes volumes que les collisions
 * (`PieceShapes.ts`).
 *
 * Tout est fait d'ÉLÉMENTS : un polygone de matière, épaissi. Chacun a un rang (`order`),
 * dans l'ordre où il se pose pendant la construction, du bas vers le haut.
 */
import { CONFIG } from '../config'
import { createRandom, type Random } from '../utils/random'
import { DIR_VEC, type PieceSpec, type Vec3 } from './BuildGrid'
import { NO_EDIT, rightOf, type EditCode } from './Edit'
import type { MaterialType } from './materials'
import {
  area,
  counterClockwise,
  doorLeaf,
  floorAngle,
  panelPoint,
  panelRegion,
  pieceRails,
  railNormal,
  rampParts,
  roofPanes,
  wallOpenings,
  type Pane,
  type PlanPoint,
  type PlanPolygon,
  type PlanRect,
  type Rail,
  type RampPart,
} from './PieceShapes'

/** Prisme prêt à dessiner : deux faces parallèles et leurs coordonnées de texture. */
export interface ModelElement {
  readonly front: readonly Vec3[]
  readonly back: readonly Vec3[]
  readonly uvs: readonly PlanPoint[]
  readonly color: string
  /** Moment où l'élément est posé, de 0 (premier) à 1 (dernier). */
  readonly order: number
}

type RawElement = Omit<ModelElement, 'order'>
type Placer = (point: PlanPoint, h: number) => Vec3

interface MaterialLook {
  /** Teintes de la matière, alternées au hasard. */
  readonly tones: readonly string[]
  /** Poutres, encadrements et charpente. */
  readonly beam: string
  /** Planches ou tôles d'une porte. */
  readonly door: readonly string[]
  /** Un mur est tenu par des traverses. */
  readonly battens: boolean
  readonly cover: (sheet: Sheet, tones: readonly string[], random: Random) => RawElement[]
}

/**
 * Surface à couvrir : une partie de plan, et la façon de la placer dans le monde.
 * L'épaisseur `h` va de `-half` à `half`.
 */
interface Sheet {
  readonly region: readonly PlanPolygon[]
  readonly place: Placer
  readonly half: number
  /** Sens de la longueur des planches. */
  readonly alongQ: boolean
  /** Lignes que les éléments ne franchissent pas : bords et ouvertures. */
  readonly cutsP: readonly number[]
  readonly cutsQ: readonly number[]
  /**
   * Mur : chaque élément s'arrête net, les bords obliques forment un escalier.
   * Sinon le dessus doit être régulier, et les éléments suivent le bord.
   */
  readonly style: 'wall' | 'deck' | 'roof'
}

const TH = CONFIG.build.thickness
const RAIL_HEIGHT = CONFIG.build.railHeight
const RAIL_THICKNESS = CONFIG.build.railThickness
const LAYOUT_SEED = 42
/** Aire (m²) sous laquelle un morceau ne se voit pas. */
const MIN_AREA = 1e-4
const TOLERANCE = 1e-4

/** Planches : largeur visée, jour entre deux, travers des bouts (m). */
const PLANK = { width: 0.42, gap: [0.03, 0.075], skew: 0.035, end: 0.06, thickness: 0.09 } as const
/** Part des planches faites de deux morceaux, et endroits possibles de la coupe. */
const SPLIT_CHANCE = 0.35
const SPLIT_MIN_LENGTH = 2.4
const SPLIT_RANGE = [0.3, 0.7] as const
const SPLIT_GAP = 0.05
/** Briques d'un mur. */
const BRICK = { length: 0.62, height: 0.27, joint: 0.018, end: 0.05, relief: 0.035 } as const
/** Briques manquantes : on voit au travers. */
const MISSING_CHANCE = 0.05
/** Carreaux d'un sol, tuiles d'un toit. */
const PAVING = { length: 0.64, height: 0.64, joint: 0.022 } as const
const TILE_COURSE = { length: 0.56, height: 0.8, joint: 0.022 } as const
/** Le bas d'une tuile de toit ressort, le haut passe sous la suivante (m). */
const TILE_TILT = 0.07
/** Tôles : dimensions visées et petites pièces rapportées. */
const PLATE = { width: 1.15, height: 1.35, variation: 0.22, joint: 0.025, relief: 0.03 } as const
const PATCHES_PER_AREA = 0.22
const PATCH = { width: [0.4, 0.8], height: [0.3, 0.6] } as const
const PLATE_FRAME = 0.075
/** Variation du dessus d'un sol : assez pour accrocher la lumière, pas pour trébucher. */
const DECK_RELIEF = 0.02

const BEAM = 0.13
const OPENING_TRIM = 0.09
/** Débord des encadrements et des poutres par rapport à la face d'un mur. */
const TRIM_RELIEF = 0.02

/** Marches par étage monté, et leurs dimensions (m). */
const STEPS_PER_STOREY = 15
const TREAD_THICKNESS = 0.075
const TREAD_GAP = 0.035
/** Contremarche sous le nez des marches : épaisseur, et part de la hauteur qu'elle ferme. */
const RISER = { thickness: 0.04, cover: 0.6 } as const
const STRINGER = { width: 0.12, top: -0.06, bottom: -0.3 } as const
/** Au-delà de cette largeur, un escalier a un limon au milieu. */
const MIDDLE_STRINGER_WIDTH = 3
const BRACE = { width: 0.12, top: -0.3, bottom: -0.36 } as const

const DOOR_BATTEN = 0.14
const DOOR_KNOB = 0.07

const WOOD_BEAM = '#a87144'

export const MATERIAL_LOOKS: Readonly<Record<MaterialType, MaterialLook>> = {
  wood: {
    tones: ['#dba66d', '#c98f56', '#e8bb86', '#b98049', '#d49c62', '#ad7442'],
    beam: WOOD_BEAM,
    door: ['#efebe1', '#dfd9cc', '#f7f4ec'],
    battens: true,
    cover: layPlanks,
  },
  stone: {
    tones: ['#cb7a5c', '#b5654a', '#dc8f6e', '#a15740', '#d38766', '#c07054'],
    beam: WOOD_BEAM,
    door: ['#efebe1', '#dfd9cc', '#f7f4ec'],
    battens: false,
    cover: layBricks,
  },
  metal: {
    tones: ['#b9c6d0', '#cdd7de', '#a3b3c0', '#b1bfc6', '#cbb694', '#c0cdd6'],
    beam: '#64727f',
    door: ['#e3eaef', '#d3dce3'],
    battens: false,
    cover: layPlates,
  },
}

export function pieceModel(spec: PieceSpec, edit: EditCode, material: MaterialType): ModelElement[] {
  const look = MATERIAL_LOOKS[material]
  const random = createRandom(LAYOUT_SEED)
  const rails = () => pieceRails(spec, edit).flatMap((rail) => railModel(look, rail, random))
  switch (spec.type) {
    case 'wall': return inBuildOrder(wallModel(look, spec, edit, random), random)
    case 'floor': return inBuildOrder([...floorModel(look, spec, edit, random), ...rails()], random)
    case 'roof': return inBuildOrder(roofModel(look, roofPanes(spec, edit), random), random)
    case 'ramp': return inBuildOrder([
      ...rampParts(spec, edit).flatMap((part) => part.kind === 'flight' ? flightModel(look, material, part, random) : landingModel(look, part, random)),
      ...rails(),
    ], random)
  }
}

/** Battant d'une porte, charnière à l'origine, fermé. */
export function doorModel(spec: PieceSpec, column: number, material: MaterialType): ModelElement[] {
  const look = MATERIAL_LOOKS[material]
  const random = createRandom(LAYOUT_SEED)
  const { width, height } = doorLeaf(column)
  const place: Placer = (point, h) => panelPoint(spec, point, h)
  const half = TH / 4
  const whole: PlanRect = { left: 0, right: width, bottom: 0, top: height }
  const sheet = createSheet([rectangle(whole)], place, half, 'wall')
  const elements = layPlanks(sheet, look.door, random)
  const add = (polygon: PlanPolygon, bottom: number, top: number) =>
    elements.push(extrude(polygon, frameOf(polygon), bottom, top, look.beam, place))
  for (const side of [-1, 1]) {
    const [inner, outer] = [side * half * 0.8, side * (half + TRIM_RELIEF)]
    const [low, high] = [Math.min(inner, outer), Math.max(inner, outer)]
    for (const q of [height * 0.16, height * 0.8]) {
      add(rectangle({ left: DOOR_KNOB, right: width - DOOR_KNOB, bottom: q, top: q + DOOR_BATTEN }), low, high)
    }
    add(band([DOOR_BATTEN, height * 0.2], [width - DOOR_BATTEN, height * 0.84], DOOR_BATTEN), low, high)
    const knob = { left: width - 3 * DOOR_KNOB, right: width - 2 * DOOR_KNOB, bottom: height / 2, top: height / 2 + 2 * DOOR_KNOB }
    add(rectangle(knob), Math.min(inner, outer * 1.6), Math.max(inner, outer * 1.6))
  }
  return inBuildOrder(elements, random)
}

/** Les éléments se posent du bas vers le haut, avec un peu de désordre. */
function inBuildOrder(elements: readonly RawElement[], random: Random): ModelElement[] {
  const disorder = 0.6
  const ranked = elements
    .map((element) => ({
      element,
      height: Math.min(...element.front.map(({ y }) => y), ...element.back.map(({ y }) => y)) + random.range(0, disorder),
    }))
    .sort((a, b) => a.height - b.height)
  return ranked.map(({ element }, i) => ({ ...element, order: i / ranked.length }))
}

// ---------------------------------------------------------------- pièces

function createSheet(
  region: readonly PlanPolygon[], place: Placer, half: number, style: Sheet['style'], openings: readonly PlanRect[] = [], alongQ = true,
): Sheet {
  const bounds = boundsOf(region.flat())
  const cuts = (values: readonly number[]) => [...new Set(values)].sort((a, b) => a - b)
  return {
    region,
    place,
    half,
    alongQ,
    style,
    cutsP: cuts([bounds.left, bounds.right, ...openings.flatMap(({ left, right }) => [left, right])]),
    cutsQ: cuts([bounds.bottom, bounds.top, ...openings.flatMap(({ bottom, top }) => [bottom, top])]),
  }
}

function wallModel(look: MaterialLook, spec: PieceSpec, edit: EditCode, random: Random) {
  const region = panelRegion(spec, edit)
  const openings = edit === NO_EDIT ? [] : wallOpenings(edit)
  const place: Placer = (point, h) => panelPoint(spec, point, h)
  const sheet = createSheet(region, place, TH / 2, 'wall', openings)
  const elements = look.cover(sheet, look.tones, random)
  if (look.battens) elements.push(...battens(sheet, random))
  // Encadrement mince des fenêtres et des portes, sans seuil pour les portes.
  const half = TH / 2 + TRIM_RELIEF
  for (const { left, right, bottom, top } of openings) {
    const sill = bottom > sheet.cutsQ[0]!
    const base = sill ? bottom - OPENING_TRIM : bottom
    const strips: PlanRect[] = [
      { left: left - OPENING_TRIM, right: left, bottom: base, top: top + OPENING_TRIM },
      { left: right, right: right + OPENING_TRIM, bottom: base, top: top + OPENING_TRIM },
      { left, right, bottom: top, top: top + OPENING_TRIM },
      ...(sill ? [{ left, right, bottom: base, top: bottom }] : []),
    ]
    for (const strip of strips) elements.push(extrude(rectangle(strip), frameOf(rectangle(strip)), -half, half, look.beam, place))
  }
  return elements
}

function floorModel(look: MaterialLook, spec: PieceSpec, edit: EditCode, random: Random) {
  // Une passerelle est posée en biais : on couvre la région tournée, puis on la ramène.
  const angle = floorAngle(edit)
  const region = panelRegion(spec, edit).map((polygon) => polygon.map((point) => rotate(point, -angle)))
  const place: Placer = (point, h) => panelPoint(spec, rotate(point, angle), h)
  const sheet = createSheet(region, place, TH / 2, 'deck')
  return [...look.cover(sheet, look.tones, random), ...joists(look, sheet)]
}

function landingModel(look: MaterialLook, { center, width, run }: RampPart, random: Random) {
  const [w, r] = [width / 2, run / 2]
  const place: Placer = ([p, q], h) => ({ x: center.x + p, y: center.y + h, z: center.z + q })
  const sheet = createSheet([rectangle({ left: -w, right: w, bottom: -r, top: r })], place, TH / 2, 'deck')
  return [...look.cover(sheet, look.tones, random), ...joists(look, sheet)]
}

/** Solives sous un plancher, en travers des planches. */
function joists(look: MaterialLook, sheet: Sheet) {
  const { region, place, half, cutsP, cutsQ } = sheet
  const [left, right] = [cutsP[0]!, cutsP.at(-1)!]
  const [bottom, top] = [cutsQ[0]!, cutsQ.at(-1)!]
  const elements: RawElement[] = []
  for (const at of [0.12, 0.5, 0.88]) {
    const q = bottom + (top - bottom) * at - BEAM / 2
    const strip = rectangle({ left, right, bottom: q, top: q + BEAM })
    for (const polygon of region) addClipped(elements, polygon, strip, -half - TRIM_RELIEF, 0, look.beam, place)
  }
  return elements
}

/** Partie plane d'un toit : `y = height + slopeX * x + slopeZ * z`. */
interface RoofSlope {
  readonly height: number
  readonly slopeX: number
  readonly slopeZ: number
  readonly region: PlanPolygon[]
}

/** Regroupe les pans coplanaires, pour couvrir une pente unie d'un seul tenant. */
function roofSlopes(panes: readonly Pane[]): RoofSlope[] {
  const slopes: RoofSlope[] = []
  for (const [a, b, c] of panes) {
    const det = (b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z)
    const slopeX = ((b.y - a.y) * (c.z - a.z) - (c.y - a.y) * (b.z - a.z)) / det
    const slopeZ = ((c.y - a.y) * (b.x - a.x) - (b.y - a.y) * (c.x - a.x)) / det
    const height = a.y - a.x * slopeX - a.z * slopeZ
    const same = (x: number, y: number) => Math.abs(x - y) < TOLERANCE
    let slope = slopes.find((s) => same(s.height, height) && same(s.slopeX, slopeX) && same(s.slopeZ, slopeZ))
    if (!slope) slopes.push(slope = { height, slopeX, slopeZ, region: [] })
    slope.region.push(counterClockwise([a, b, c].map(({ x, z }) => [x, z] as const)))
  }
  return slopes
}

/** Couverture d'un toit : dans chaque pan, `q` monte la pente. */
function roofModel(look: MaterialLook, panes: readonly Pane[], random: Random) {
  return roofSlopes(panes).flatMap(({ height, slopeX, slopeZ, region }) => {
    const angle = Math.atan2(slopeZ, slopeX) - Math.PI / 2
    const place: Placer = (point, h) => {
      const [x, z] = rotate(point, angle)
      // Centré sous la surface praticable, qui est le haut des pans.
      return { x, y: height + x * slopeX + z * slopeZ - TH / 2 + h, z }
    }
    const sheet = createSheet(region.map((polygon) => polygon.map((point) => rotate(point, -angle))), place, TH / 2, 'roof')
    const elements = look.cover(sheet, look.tones, random)
    // Une poutre mince sous chaque bord et sous chaque pli.
    for (const { edge, owner } of freeEdges(sheet.region)) {
      addClipped(elements, owner, edgeStrip(edge, BEAM), -TH / 2 - TRIM_RELIEF, 0, look.beam, place)
    }
    return elements
  })
}

/** Garde-corps : un muret de la matière de la pièce, sous une lisse. */
function railModel(look: MaterialLook, rail: Rail, random: Random) {
  const { from, to } = rail
  const [nx, nz] = railNormal(rail)
  const length = Math.hypot(to.x - from.x, to.z - from.z)
  const [dx, dz] = [(to.x - from.x) / length, (to.z - from.z) / length]
  const rise = to.y - from.y
  const place: Placer = ([p, q], h) => ({ x: from.x + dx * p + nx * h, y: from.y + q, z: from.z + dz * p + nz * h })
  const slab = (bottom: number, top: number): PlanPolygon => [[0, bottom], [length, rise + bottom], [length, rise + top], [0, top]]
  const sheet = createSheet([slab(0, RAIL_HEIGHT - BEAM / 2)], place, RAIL_THICKNESS / 2, 'wall')
  const elements = look.cover(sheet, look.tones, random)
  const half = RAIL_THICKNESS / 2 + TRIM_RELIEF
  const cap = slab(RAIL_HEIGHT - BEAM, RAIL_HEIGHT)
  elements.push(extrude(cap, frameOf(cap), -half, half, look === MATERIAL_LOOKS.stone ? pick(look.tones, random) : look.beam, place))
  return elements
}

// ---------------------------------------------------------------- escalier

/**
 * Volée de marches posées sur des limons, contreventés par en dessous. Les collisions,
 * elles, suivent la pente.
 */
function flightModel(look: MaterialLook, material: MaterialType, { dir, center, width, run, rise }: RampPart, random: Random) {
  const [fx, fz] = DIR_VEC[dir]
  const [rx, rz] = rightOf(dir)
  // `p` vers la droite, `q` vers l'avant ; `slope` vaut 1 pour suivre la pente.
  const placer = (slope: 0 | 1): Placer => ([p, q], h) => ({
    x: center.x + rx * p + fx * q,
    y: center.y + h + slope * (q / run) * rise,
    z: center.z + rz * p + fz * q,
  })
  const flat = placer(0)
  const sloped = placer(1)
  const elements: RawElement[] = []
  const add = (polygon: PlanPolygon, bottom: number, top: number, color: string, place: Placer) =>
    elements.push(extrude(polygon, frameOf(polygon), bottom, top, color, place))
  const [left, front] = [-width / 2, -run / 2]

  // Les pièces de charpente s'arrêtent avant de traverser le plafond de l'étage du dessous.
  const foot = front + Math.max(0, (-BRACE.bottom - CONFIG.build.thickness / 2) * (run / rise))
  const stringers = [left, -left - STRINGER.width]
  if (width > MIDDLE_STRINGER_WIDTH) stringers.push(-STRINGER.width / 2)
  for (const p of stringers) {
    add(rectangle({ left: p, right: p + STRINGER.width, bottom: foot, top: -front }), STRINGER.bottom, STRINGER.top, look.beam, sloped)
  }
  // Croix de renfort sous les marches, une par bloc à peu près carré.
  const bays = Math.max(1, Math.round(run / width))
  for (let i = 0; i < bays; i++) {
    const [near, far] = [Math.max(foot, front + (run * i) / bays), front + (run * (i + 1)) / bays]
    const inset = STRINGER.width / 2
    add(band([left + inset, near], [-left - inset, far], BRACE.width), BRACE.bottom, BRACE.top, look.beam, sloped)
    add(band([-left - inset, near], [left + inset, far], BRACE.width), BRACE.bottom, BRACE.top, look.beam, sloped)
  }

  const steps = Math.round((STEPS_PER_STOREY * rise) / CONFIG.build.height)
  const stepRun = run / steps
  const stepRise = rise / steps
  for (let i = 0; i < steps; i++) {
    const near = front + i * stepRun
    const top = (i + 1) * stepRise - rise / 2
    const strip: PlanRect = { left, right: -left, bottom: near, top: near + stepRun }
    if (material === 'stone') elements.push(...stoneStep(look, strip, top - stepRise * 1.4, top, i, flat, random))
    else {
      elements.push(...boardStep(look, material, strip, top, flat, random))
      const riser = { left: left + STRINGER.width / 2, right: -left - STRINGER.width / 2, bottom: near + STRINGER.width / 2, top: near + STRINGER.width / 2 + RISER.thickness }
      const under = top - TREAD_THICKNESS
      add(rectangle(riser), under - (stepRise - TREAD_THICKNESS) * RISER.cover, under, pick(look.tones, random), flat)
    }
    // Cales entre les limons et le nez de la marche.
    for (const p of stringers) {
      add(
        rectangle({ left: p, right: p + STRINGER.width, bottom: near + stepRun * 0.12, top: near + stepRun * 0.4 }),
        top - stepRise + STRINGER.bottom / 2, top - TREAD_THICKNESS, look.beam, flat,
      )
    }
  }
  return elements
}

/** Marche en planches (deux, disjointes) ou en tôle (une seule). */
function boardStep(look: MaterialLook, material: MaterialType, { left, right, bottom, top }: PlanRect, height: number, place: Placer, random: Random) {
  const boards = material === 'wood' ? 2 : 1
  const depth = (top - bottom) / boards
  return Array.from({ length: boards }, (_, i) => {
    const near = bottom + i * depth
    const skew = () => random.range(0, material === 'wood' ? PLANK.skew : 0)
    const polygon: PlanPolygon = [
      [left + skew(), near + skew()], [right - skew(), near + skew()],
      [right - skew(), near + depth - TREAD_GAP], [left + skew(), near + depth - TREAD_GAP],
    ]
    const level = height - random.range(0, DECK_RELIEF)
    return extrude(polygon, frameOf(polygon), level - TREAD_THICKNESS, level, pick(look.tones, random), place)
  })
}

/** Marche maçonnée : une rangée de briques pleines. */
function stoneStep(look: MaterialLook, strip: PlanRect, low: number, high: number, row: number, place: Placer, random: Random) {
  const elements: RawElement[] = []
  for (const [from, to] of brickRow(strip.left, strip.right, BRICK.length, row, random)) {
    const polygon = rectangle({ left: from, right: to, bottom: strip.bottom + random.range(0, DECK_RELIEF), top: strip.top })
    elements.push(extrude(polygon, frameOf(polygon), low, high - random.range(0, DECK_RELIEF), pick(look.tones, random), place))
  }
  return elements
}

// ---------------------------------------------------------------- matières

/** Planches brutes : jamais droites, jamais jointives, parfois en deux morceaux. */
function layPlanks(sheet: Sheet, tones: readonly string[], random: Random): RawElement[] {
  const { region, place, half, alongQ, style } = sheet
  const elements: RawElement[] = []
  const across = alongQ ? sheet.cutsP : sheet.cutsQ
  const wall = style === 'wall'
  const jitter = (max: number) => random.range(-max, max)
  forEachStrip(across, PLANK.width, (from, to) => {
    const center = (from + to) / 2
    const reach = (to - from - random.range(...PLANK.gap)) / 2
    for (const [low, high] of spansAt(region, alongQ, center)) {
      const cut = high - low > SPLIT_MIN_LENGTH && random.next() < SPLIT_CHANCE ? low + (high - low) * random.range(...SPLIT_RANGE) : high
      for (const [start, end] of cut < high ? [[low, cut], [cut + SPLIT_GAP, high]] as const : [[low, high]] as const) {
        const skew = Math.min(PLANK.skew, reach / 3)
        const [a, b] = [jitter(skew), jitter(skew)]
        // Les bouts d'un mur sont irréguliers ; un plancher va jusqu'au bord.
        const ragged = () => (wall ? random.range(0, Math.min(PLANK.end, (end - start) * PLANK.end)) : 0)
        const quad: PlanPolygon = [
          [center - reach + a, start + ragged()], [center + reach + a, start + ragged()],
          [center + reach + b, end - ragged()], [center - reach + b, end - ragged()],
        ]
        const polygon = alongQ ? quad : counterClockwise(quad.map(([x, y]) => [y, x] as const))
        const thickness = Math.min(PLANK.thickness, half * 1.2)
        const top = wall ? thickness / 2 + jitter(half - thickness / 2) : half - random.range(0, DECK_RELIEF)
        const color = pick(tones, random)
        if (wall) elements.push(extrude(polygon, frameOf(polygon, alongQ), top - thickness, top, color, place))
        else for (const part of region) addClipped(elements, part, polygon, top - thickness, top, color, place, frameOf(polygon, alongQ))
      }
    }
  })
  return elements
}

/** Traverses minces qui tiennent les planches d'un mur, sur ses deux faces. */
function battens({ region, place, half, cutsQ }: Sheet, random: Random) {
  const elements: RawElement[] = []
  const [bottom, top] = [cutsQ[0]!, cutsQ.at(-1)!]
  const height = Math.min(BEAM, (top - bottom) / 6)
  for (const at of [0.17, 0.83]) {
    const q = bottom + (top - bottom) * at - height / 2
    for (const [left, right] of spansAt(region, false, q + height / 2)) {
      for (const side of [-1, 1]) {
        const lean = random.range(-0.03, 0.03)
        const polygon: PlanPolygon = [[left, q - lean], [right, q + lean], [right, q + lean + height], [left, q - lean + height]]
        const [inner, outer] = [side * half * 0.35, side * (half + TRIM_RELIEF / 2)]
        elements.push(extrude(polygon, frameOf(polygon), Math.min(inner, outer), Math.max(inner, outer), WOOD_BEAM, place))
      }
    }
  }
  return elements
}

/** Rangées de briques décalées, en relief, ou carreaux et tuiles sur une pièce à plat. */
function layBricks(sheet: Sheet, tones: readonly string[], random: Random): RawElement[] {
  const { region, place, half, cutsP, cutsQ, style } = sheet
  const elements: RawElement[] = []
  const { length, height, joint } = { wall: BRICK, deck: PAVING, roof: TILE_COURSE }[style]
  let row = 0
  forEachStrip(cutsQ, height, (bottom, top) => {
    row++
    if (style === 'wall') {
      for (const [left, right] of spansAt(region, false, (bottom + top) / 2)) {
        for (const [from, to] of brickRow(left, right, length, row, random)) {
          const inside = from > left + TOLERANCE && to < right - TOLERANCE
          if (inside && random.next() < MISSING_CHANCE) continue
          // Les bouts de rangée sont dentelés.
          const polygon = rectangle({
            left: from + (from > left + TOLERANCE ? 0 : random.range(0, BRICK.end)),
            right: to - (to < right - TOLERANCE ? 0 : random.range(0, BRICK.end)),
            bottom: bottom + joint / 2,
            top: top - joint / 2,
          })
          const depth = () => half - BRICK.relief / 2 + random.range(-BRICK.relief, BRICK.relief)
          elements.push(extrude(polygon, frameOf(polygon), -depth(), depth(), pick(tones, random), place))
        }
      }
      return
    }
    // Des tuiles se chevauchent en quinconce ; des carreaux sont alignés.
    const roof = style === 'roof'
    for (const [from, to] of brickRow(cutsP[0]!, cutsP.at(-1)!, length, roof ? row : 0, random)) {
      const polygon = rectangle({ left: from, right: to, bottom: bottom + joint / 2, top: top - joint / 2 })
      const level = half - random.range(0, DECK_RELIEF)
      const color = pick(tones, random)
      for (const part of region) addClipped(elements, part, polygon, -half * 0.5, level, color, place, frameOf(polygon), roof ? TILE_TILT : 0)
    }
  })
  return elements
}

/** Tôles de tailles inégales, avec des pièces rapportées et un cadre mince. */
function layPlates(sheet: Sheet, tones: readonly string[], random: Random): RawElement[] {
  const { region, place, half, cutsP, cutsQ, style } = sheet
  const elements: RawElement[] = []
  const flat = style !== 'wall'
  const [bottom, top] = [cutsQ[0]!, cutsQ.at(-1)!]
  const plate = (rect: PlanRect, relief: number, color: string) => {
    const polygon = rectangle(rect)
    // Une pièce à plat ne dépasse que par en dessous.
    const front = flat ? half - random.range(0, DECK_RELIEF) : half * 0.55 + relief
    const back = flat ? -half * 0.3 - relief : -(half * 0.55 + random.range(0, PLATE.relief))
    for (const part of region) addClipped(elements, part, polygon, back, front, color, place, frameOf(polygon))
  }
  forEachStrip(cutsP, PLATE.width, (left, right) => {
    const count = Math.max(1, Math.round((top - bottom) / PLATE.height + random.range(-0.5, 0.5)))
    const edges = Array.from({ length: count + 1 }, (_, i) => {
      const shift = i === 0 || i === count ? 0 : random.range(-PLATE.variation, PLATE.variation)
      return bottom + ((top - bottom) * i) / count + shift
    })
    for (let i = 0; i < count; i++) {
      const rect = { left: left + PLATE.joint / 2, right: right - PLATE.joint / 2, bottom: edges[i]! + PLATE.joint / 2, top: edges[i + 1]! - PLATE.joint / 2 }
      plate(rect, random.range(0, PLATE.relief), pick(tones, random))
    }
  })
  if (!flat) {
    const [left, right] = [cutsP[0]!, cutsP.at(-1)!]
    const patches = Math.round((right - left) * (top - bottom) * PATCHES_PER_AREA)
    for (let i = 0; i < patches; i++) {
      const [width, height] = [random.range(...PATCH.width), random.range(...PATCH.height)]
      const p = random.range(left, right - width)
      const q = random.range(bottom, top - height)
      const color = pick(tones, random)
      const polygon = rectangle({ left: p, right: p + width, bottom: q, top: q + height })
      const covered = region.reduce((sum, part) => sum + area(clip(part, polygon)), 0)
      // Une pièce rapportée ne déborde pas dans le vide.
      if (covered < width * height - TOLERANCE) continue
      elements.push(extrude(polygon, frameOf(polygon), -half - TRIM_RELIEF / 2, half + TRIM_RELIEF / 2, color, place))
    }
  }
  const frame = half + (flat ? 0 : TRIM_RELIEF)
  for (const { edge, owner } of freeEdges(region)) {
    addClipped(elements, owner, edgeStrip(edge, PLATE_FRAME), -frame, frame, MATERIAL_LOOKS.metal.beam, place)
  }
  return elements
}

function pick(tones: readonly string[], random: Random) {
  return tones[Math.floor(random.next() * tones.length)]!
}

/** Découpe chaque intervalle entre deux lignes en bandes de largeur proche de `size`. */
function forEachStrip(cuts: readonly number[], size: number, visit: (from: number, to: number) => void) {
  for (let i = 0; i < cuts.length - 1; i++) {
    const [from, to] = [cuts[i]!, cuts[i + 1]!]
    if (to - from < TOLERANCE) continue
    const count = Math.max(1, Math.round((to - from) / size))
    for (let k = 0; k < count; k++) visit(from + ((to - from) * k) / count, from + ((to - from) * (k + 1)) / count)
  }
}

/** Joints verticaux d'une rangée : une rangée sur deux est décalée d'une demi-brique. */
function brickRow(left: number, right: number, size: number, row: number, random: Random): [number, number][] {
  const count = Math.max(1, Math.round((right - left) / size))
  const step = (right - left) / count
  const joints = [left]
  for (let i = row % 2 === 0 ? 1 : 0.5; i < count; i++) joints.push(left + i * step + random.range(-0.06, 0.06) * step)
  joints.push(right)
  return joints.slice(1).map((joint, i) => [
    joints[i]! + (i === 0 ? 0 : BRICK.joint / 2),
    joint - (i === joints.length - 2 ? 0 : BRICK.joint / 2),
  ])
}

// ---------------------------------------------------------------- géométrie plane

/** Rectangle qui donne le sens du fil et les coordonnées de texture d'un élément. */
interface Frame {
  readonly rect: PlanRect
  readonly alongQ: boolean
}

function boundsOf(points: readonly PlanPoint[]): PlanRect {
  const p = points.map((point) => point[0])
  const q = points.map((point) => point[1])
  return { left: Math.min(...p), right: Math.max(...p), bottom: Math.min(...q), top: Math.max(...q) }
}

function frameOf(polygon: PlanPolygon, alongQ?: boolean): Frame {
  const rect = boundsOf(polygon)
  return { rect, alongQ: alongQ ?? rect.top - rect.bottom > rect.right - rect.left }
}

function rectangle({ left, right, bottom, top }: PlanRect): PlanPolygon {
  return [[left, bottom], [right, bottom], [right, top], [left, top]]
}

function rotate([p, q]: PlanPoint, angle: number): PlanPoint {
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
  return [p * cos - q * sin, p * sin + q * cos]
}

/** Bande de largeur donnée, centrée sur un segment. */
function band([ap, aq]: PlanPoint, [bp, bq]: PlanPoint, width: number): PlanPolygon {
  const length = Math.hypot(bp - ap, bq - aq)
  const np = (-(bq - aq) / length) * (width / 2)
  const nq = ((bp - ap) / length) * (width / 2)
  return [[ap - np, aq - nq], [bp - np, bq - nq], [bp + np, bq + nq], [ap + np, aq + nq]]
}

/** Épaissit un polygone entre `bottom` et `top`. `tilt` : ce que perd le dessus en montant vers `q`. */
function extrude(polygon: PlanPolygon, { rect, alongQ }: Frame, bottom: number, top: number, color: string, place: Placer, tilt = 0): RawElement {
  const u = (p: number) => (p - rect.left) / (rect.right - rect.left)
  const v = (q: number) => (q - rect.bottom) / (rect.top - rect.bottom)
  return {
    front: polygon.map((point) => place(point, top - tilt * v(point[1]))),
    back: polygon.map((point) => place(point, bottom)),
    // La texture suit la longueur de l'élément : c'est le sens du fil.
    uvs: polygon.map(([p, q]) => alongQ ? [v(q), u(p)] : [u(p), v(q)]),
    color,
  }
}

function addClipped(
  out: RawElement[], part: PlanPolygon, polygon: PlanPolygon, bottom: number, top: number, color: string, place: Placer,
  frame = frameOf(polygon), tilt = 0,
) {
  const clipped = clip(part, polygon)
  if (clipped.length >= 3) out.push(extrude(clipped, frame, bottom, top, color, place, tilt))
}

/** Intersection de deux polygones convexes (Sutherland-Hodgman). */
export function clip(subject: PlanPolygon, window: PlanPolygon): PlanPolygon {
  let output = [...subject]
  for (let i = 0; i < window.length && output.length > 0; i++) {
    const a = window[i]!
    const b = window[(i + 1) % window.length]!
    const side = ([p, q]: PlanPoint) => (b[0] - a[0]) * (q - a[1]) - (b[1] - a[1]) * (p - a[0])
    const input = output
    output = []
    input.forEach((current, k) => {
      const previous = input.at(k - 1)!
      const now = side(current)
      const before = side(previous)
      if ((now >= 0) !== (before >= 0)) {
        const t = before / (before - now)
        output.push([previous[0] + (current[0] - previous[0]) * t, previous[1] + (current[1] - previous[1]) * t])
      }
      if (now >= 0) output.push(current)
    })
  }
  return output.length >= 3 && area(output) > MIN_AREA ? output : []
}

/**
 * Parties pleines d'une région le long d'une ligne : verticale en `p = at` si `alongQ`,
 * sinon horizontale en `q = at`. Les morceaux qui se touchent sont réunis.
 */
export function spansAt(region: readonly PlanPolygon[], alongQ: boolean, at: number): [number, number][] {
  const [across, along] = alongQ ? [0, 1] as const : [1, 0] as const
  const spans: [number, number][] = []
  for (const polygon of region) {
    const crossings: number[] = []
    polygon.forEach((from, i) => {
      const to = polygon[(i + 1) % polygon.length]!
      const [a, b] = [from[across] - at, to[across] - at]
      if ((a < 0) === (b < 0)) return
      crossings.push(from[along] + ((to[along] - from[along]) * a) / (a - b))
    })
    if (crossings.length === 2) spans.push([Math.min(...crossings), Math.max(...crossings)])
  }
  spans.sort((a, b) => a[0] - b[0])
  const merged: [number, number][] = []
  for (const span of spans) {
    const last = merged.at(-1)
    if (last && span[0] <= last[1] + TOLERANCE) last[1] = Math.max(last[1], span[1])
    else merged.push(span)
  }
  return merged.filter(([from, to]) => to - from > TOLERANCE)
}

type Edge = readonly [PlanPoint, PlanPoint]

/** Portions de bord qui ne touchent aucun autre polygone de la région, matière à gauche. */
export function freeEdges(region: readonly PlanPolygon[]): { readonly edge: Edge, readonly owner: PlanPolygon }[] {
  const free: { edge: Edge, owner: PlanPolygon }[] = []
  for (const owner of region) {
    owner.forEach((from, i) => {
      const to = owner[(i + 1) % owner.length]!
      const length = Math.hypot(to[0] - from[0], to[1] - from[1])
      const [up, uq] = [(to[0] - from[0]) / length, (to[1] - from[1]) / length]
      const along = ([p, q]: PlanPoint) => (p - from[0]) * up + (q - from[1]) * uq
      const away = ([p, q]: PlanPoint) => Math.abs((q - from[1]) * up - (p - from[0]) * uq)
      let pieces: [number, number][] = [[0, length]]
      for (const other of region) {
        if (other === owner) continue
        other.forEach((a, k) => {
          const b = other[(k + 1) % other.length]!
          if (away(a) > TOLERANCE || away(b) > TOLERANCE) return
          const [low, high] = [Math.min(along(a), along(b)), Math.max(along(a), along(b))]
          pieces = pieces.flatMap(([start, end]): [number, number][] =>
            high <= start || low >= end ? [[start, end]] : [[start, low], [high, end]])
            .filter(([start, end]) => end - start > TOLERANCE)
        })
      }
      const point = (t: number): PlanPoint => [from[0] + up * t, from[1] + uq * t]
      for (const [start, end] of pieces) free.push({ edge: [point(start), point(end)], owner })
    })
  }
  return free
}

/** Bande de largeur `width` à gauche d'un bord. */
function edgeStrip([from, to]: Edge, width: number): PlanPolygon {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1])
  const np = (-(to[1] - from[1]) / length) * width
  const nq = ((to[0] - from[0]) / length) * width
  return [from, to, [to[0] + np, to[1] + nq], [from[0] + np, from[1] + nq]]
}
