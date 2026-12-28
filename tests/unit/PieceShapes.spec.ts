import { describe, expect, it } from 'vitest'
import { CONFIG } from '../../app/game/config'
import { floorSpec, rampSpec, roofSpec, wallSpec, type PieceSpec } from '../../app/game/build/BuildGrid'
import {
  decodeRampRoute, encodeRampRoute, hasTile, isValidEdit, maskOf, NO_EDIT, WALL_DOOR, WALL_EDITS, WALL_WINDOW, type EditCode,
} from '../../app/game/build/Edit'
import { MATERIAL_TYPES } from '../../app/game/build/materials'
import { clip, doorModel, freeEdges, pieceModel, spansAt } from '../../app/game/build/pieceModel'
import {
  area, doorAngle, doorLeafShape, doorRect, panelRegion, pieceRails, pieceShapes, rampParts, roofPanes, type PieceShape,
} from '../../app/game/build/PieceShapes'

const { tile: T, height: H, thickness: TH, railHeight: RAIL } = CONFIG.build

/** Volume d'une forme (m³). */
function volume(shape: PieceShape) {
  if (shape.kind === 'box') return shape.size.x * shape.size.y * shape.size.z
  const [origin, ...others] = shape.face
  const { extrude } = shape
  let total = 0
  for (let i = 0; i < others.length - 1; i++) {
    const [a, b, c] = [origin!, others[i]!, others[i + 1]!]
    const u = [b.x - a.x, b.y - a.y, b.z - a.z] as const
    const v = [c.x - a.x, c.y - a.y, c.z - a.z] as const
    const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as const
    total += (cross[0] * extrude.x + cross[1] * extrude.y + cross[2] * extrude.z) / 2
  }
  return Math.abs(total)
}
const total = (spec: PieceSpec, edit: EditCode) => pieceShapes(spec, edit).reduce((sum, shape) => sum + volume(shape), 0)
/** Part pleine d'un mur, entre 0 et 1. */
const filled = (edit: EditCode) => panelRegion(wallSpec(0, 0, 0, 0), edit).reduce((sum, polygon) => sum + area(polygon), 0) / (T * H)
const bounds = (edit: EditCode) => {
  const points = panelRegion(wallSpec(0, 0, 0, 0), edit).flat()
  const [p, q] = [points.map((point) => point[0]), points.map((point) => point[1])]
  return { left: Math.min(...p), right: Math.max(...p), bottom: Math.min(...q), top: Math.max(...q) }
}

describe('mur', () => {
  const wall = wallSpec(0, 0, 0, 0)

  it('est d\'un seul bloc sans édition', () => {
    expect(pieceShapes(wall, NO_EDIT)).toHaveLength(1)
    expect(total(wall, NO_EDIT)).toBeCloseTo(T * H * TH)
  })

  it('a des polygones convexes et bien orientés, quelle que soit la forme', () => {
    for (const edit of WALL_EDITS) {
      for (const polygon of panelRegion(wall, edit)) {
        expect(area(polygon), String(edit)).toBeGreaterThan(0)
        polygon.forEach(([ap, aq], i) => {
          const [bp, bq] = polygon[(i + 1) % polygon.length]!
          const [cp, cq] = polygon[(i + 2) % polygon.length]!
          expect((bp - ap) * (cq - bq) - (bq - aq) * (cp - bp)).toBeGreaterThanOrEqual(-1e-9)
        })
      }
    }
  })

  it('garde le même volume dans un miroir', () => {
    const mirrored = [[[3], [5]], [[0, 3], [2, 5]], [[1, 2, 4, 5], [0, 1, 3, 4]], [[5, 7, 8], [3, 6, 7]], [[1, 2, 4, 5, 7, 8], [0, 1, 3, 4, 6, 7]]] as const
    for (const [a, b] of mirrored) expect(filled(maskOf(...a))).toBeCloseTo(filled(maskOf(...b)))
  })

  it('coupe un triangle d\'un coin à l\'autre', () => {
    for (const tiles of [[5, 7, 8], [3, 6, 7], [0, 1, 3], [1, 2, 5]]) expect(filled(maskOf(...tiles))).toBeCloseTo(0.5)
  })

  it('a les proportions de la référence pour les murs partiels', () => {
    const half = bounds(maskOf(6, 7, 8))
    expect(half.top).toBeCloseTo(0)
    const low = bounds(maskOf(3, 4, 5, 6, 7, 8))
    expect((low.top - low.bottom) / H).toBeCloseTo(0.27)
    const narrow = bounds(maskOf(1, 2, 4, 5, 7, 8))
    expect((narrow.right - narrow.left) / T).toBeCloseTo(0.24)
    expect(narrow.top).toBeCloseTo(H / 2)
    const small = bounds(maskOf(1, 2, 4, 5, 6, 7, 8))
    expect((small.right - small.left) / T).toBeCloseTo(0.53)
    expect(small.top).toBeCloseTo(0)
  })

  it('laisse passer un personnage sous une arche et par une porte', () => {
    const arch = panelRegion(wall, maskOf(0, 1, 2, 4))
    expect(spansAt(arch, true, 0)[0]![0]).toBeGreaterThan(CONFIG.player.height - H / 2)
    const { left, right, bottom, top } = doorRect(1)
    expect(right - left).toBeGreaterThan(3 * CONFIG.player.radius)
    expect(top - bottom).toBeGreaterThan(CONFIG.player.height + 0.2)
  })

  it('a une porte plus haute qu\'un mur à mi-hauteur', () => {
    expect(bounds(maskOf(1, 4, 6, 7, 8)).top).toBeGreaterThan(doorRect(1).top)
  })
})

describe('porte', () => {
  it('bouche l\'ouverture une fois fermée, puis se range à la perpendiculaire', () => {
    for (const spec of [wallSpec(0, 0, 0, 0), wallSpec(0, 0, 0, 3)]) {
      const alongX = spec.sx > spec.sz
      const closed = doorLeafShape(spec, 1, 'closed')
      expect(alongX ? closed.center.x : closed.center.z).toBeCloseTo(0)
      expect(alongX ? closed.center.z : closed.center.x).toBeCloseTo(0)
      for (const [state, side] of [['positive', 1], ['negative', -1]] as const) {
        const open = doorLeafShape(spec, 1, state)
        expect(Math.sign(alongX ? open.center.z : open.center.x)).toBe(side)
        // L'animation finit là où se trouve le collider.
        const angle = doorAngle(spec, state)
        const reach = alongX ? -Math.sin(angle) : Math.sin(angle)
        expect(reach).toBeCloseTo(side)
      }
    }
  })
})

describe('sol', () => {
  const floor = floorSpec(0, 1, 0)
  const surface = (edit: EditCode) => panelRegion(floor, edit).reduce((sum, polygon) => sum + area(polygon), 0) / (T * T)

  it('perd un quart, une moitié, garde un quart de cercle ou une passerelle', () => {
    expect(surface(NO_EDIT)).toBeCloseTo(1)
    expect(surface(maskOf(3))).toBeCloseTo(3 / 4)
    expect(surface(maskOf(1, 3))).toBeCloseTo(1 / 2)
    expect(surface(maskOf(0, 1, 3))).toBeCloseTo(Math.PI / 16, 2)
    expect(surface(maskOf(1, 2))).toBeCloseTo(3 / 4)
  })

  it('a un garde-corps le long de chaque bord coupé', () => {
    const length = (edit: EditCode) =>
      pieceRails(floor, edit).reduce((sum, { from, to }) => sum + Math.hypot(to.x - from.x, to.z - from.z), 0)
    expect(pieceRails(floor, NO_EDIT)).toEqual([])
    for (const tile of [0, 1, 2, 3]) expect(length(maskOf(tile))).toBeCloseTo(T)
    for (const tiles of [[0, 1], [1, 3], [2, 3], [0, 2]]) expect(length(maskOf(...tiles))).toBeCloseTo(T)
    expect(length(maskOf(0, 1, 3))).toBeCloseTo((Math.PI / 4) * T * 0.965, 1)
    expect(length(maskOf(0, 3))).toBeCloseTo(T * Math.SQRT2)
  })

  it('pose ses garde-corps sur la partie gardée', () => {
    for (let edit = 1; isValidEdit('floor', edit); edit++) {
      const region = panelRegion(floor, edit)
      for (const { from, to } of pieceRails(floor, edit)) {
        const [x, z] = [(from.x + to.x) / 2, (from.z + to.z) / 2]
        expect(spansAt(region, true, x).some(([low, high]) => z > low && z < high), `${edit}`).toBe(true)
      }
    }
  })
})

describe('escalier', () => {
  const ramp = rampSpec(0, 0, 0, 0)
  const narrow = (...path: number[]) => encodeRampRoute(ramp, { kind: 'narrow', path })!

  it('monte d\'un étage sans trou, quelle que soit sa forme', () => {
    for (let code = NO_EDIT; isValidEdit('ramp', code); code++) {
      let y = -H / 2
      for (const { center, rise } of rampParts(ramp, code)) {
        expect(center.y - rise / 2).toBeCloseTo(y)
        y += rise
      }
      expect(y).toBeCloseTo(H / 2)
    }
  })

  it('n\'occupe que les quarts de case de son trajet', () => {
    const code = narrow(3, 1)
    expect(decodeRampRoute(ramp, code)).toEqual({ kind: 'narrow', path: [3, 1] })
    expect(pieceShapes(ramp, code)[0]).toMatchObject({ center: { x: T / 4, y: 0, z: 0 }, size: { x: T / 2 }, yaw: 0 })
  })

  it('protège le côté du vide : un garde-corps pour un demi, deux pour un L, trois pour un U', () => {
    expect(pieceRails(ramp, NO_EDIT)).toEqual([])
    for (const path of [[2, 0], [3, 1], [0, 1]]) {
      const [rail, ...others] = pieceRails(ramp, narrow(...path))
      expect(others).toEqual([])
      // Au milieu de la case, sur toute la montée.
      const alongZ = path[0]! % 2 === path[1]! % 2
      expect(Math.abs(alongZ ? rail!.from.x : rail!.from.z)).toBeLessThan(0.1)
      expect(rail!.to.y - rail!.from.y).toBeCloseTo(H)
    }
    expect(pieceRails(ramp, narrow(2, 0, 1))).toHaveLength(2)
    const back = pieceRails(ramp, narrow(2, 0, 1, 3))
    expect(back).toHaveLength(3)
    // Les deux paliers d'un U sont protégés vers l'extérieur, du côté nord ici.
    for (const { from, to } of back.slice(0, 2)) {
      expect(from.y).toBeCloseTo(to.y)
      expect(from.z).toBeCloseTo(-T / 2 + CONFIG.build.railThickness / 2)
      expect(to.z).toBeCloseTo(from.z)
    }
  })
})

describe('toit', () => {
  const roof = roofSpec(0, 1, 0)

  it('a quatre pans, puis deux une fois édité, et couvre toujours la case', () => {
    expect(pieceShapes(roof, NO_EDIT)).toHaveLength(4)
    for (let edit = NO_EDIT; isValidEdit('roof', edit); edit++) {
      if (edit !== NO_EDIT) expect(pieceShapes(roof, edit)).toHaveLength(2)
      expect(total(roof, edit)).toBeCloseTo(T * T * TH)
    }
  })

  it('relève les coins sélectionnés d\'un étage entier', () => {
    for (let edit = 1; isValidEdit('roof', edit); edit++) {
      for (const { x, y, z } of roofPanes(roof, edit).flat()) {
        const tile = (z > 0 ? 2 : 0) + (x > 0 ? 1 : 0)
        expect(roof.y + y).toBeCloseTo(hasTile(edit, tile) ? 2 * H : H)
      }
    }
  })

  it('plie la surface sur la diagonale du coin isolé', () => {
    // Coin nord-ouest seul, relevé ou abaissé : aucun pan n'est horizontal.
    for (const edit of [0b0001, 0b1110]) {
      for (const pane of roofPanes(roof, edit)) expect(new Set(pane.map(({ y }) => y)).size).toBe(2)
    }
  })

  it('tend une arête haute entre deux coins opposés relevés', () => {
    for (const edit of [maskOf(0, 3), maskOf(1, 2)]) {
      for (const pane of roofPanes(roof, edit)) expect(pane.filter(({ y }) => y > 0)).toHaveLength(2)
    }
  })
})

describe('modèle détaillé', () => {
  const square = [[0, 0], [2, 0], [2, 2], [0, 2]] as const

  it('découpe un élément par la forme de la pièce', () => {
    expect(area(clip(square, [[1, 1], [3, 1], [3, 3], [1, 3]]))).toBeCloseTo(1)
    expect(clip(square, [[3, 3], [4, 3], [4, 4], [3, 4]])).toEqual([])
  })

  it('réunit les parties pleines qui se touchent le long d\'une ligne', () => {
    const upper = [[0, 2], [2, 2], [2, 3], [0, 3]] as const
    expect(spansAt([square, upper], true, 1)).toEqual([[0, 3]])
    expect(spansAt([square, upper], false, 2.5)).toEqual([[0, 2]])
    expect(spansAt([square], true, 5)).toEqual([])
  })

  it('trouve les bords libres, même entre des morceaux de tailles différentes', () => {
    const wall = wallSpec(0, 0, 0, 0)
    const outline = (edit: EditCode) => freeEdges(panelRegion(wall, edit))
      .reduce((sum, { edge: [a, b] }) => sum + Math.hypot(b[0] - a[0], b[1] - a[1]), 0)
    const around = 2 * (T + H)
    expect(outline(NO_EDIT)).toBeCloseTo(around)
    const { left, right, bottom, top } = doorRect(1)
    // Une porte retire son seuil et ajoute deux montants et un linteau.
    expect(outline(WALL_DOOR)).toBeCloseTo(around + 2 * (top - bottom))
    expect(right).toBeGreaterThan(left)
    expect(outline(WALL_WINDOW)).toBeGreaterThan(around)
  })

  it('pose les éléments dans l\'ordre, du bas vers le haut', () => {
    for (const material of MATERIAL_TYPES) {
      const orders = pieceModel(wallSpec(0, 0, 0, 0), NO_EDIT, material)
      expect(orders[0]!.order).toBe(0)
      expect(orders.at(-1)!.order).toBeLessThan(1)
      orders.slice(1).forEach(({ order }, i) => expect(order).toBeGreaterThan(orders[i]!.order))
      const low = (element: { readonly front: readonly { readonly y: number }[] }) => Math.min(...element.front.map(({ y }) => y))
      expect(low(orders[0]!)).toBeLessThan(low(orders.at(-1)!) + H / 4)
    }
  })

  it('reste dans la case, pour chaque pièce, forme et matériau', () => {
    const specs = [wallSpec(0, 0, 0, 0), wallSpec(0, 0, 0, 3), floorSpec(0, 0, 0), rampSpec(0, 0, 0, 1), roofSpec(0, 0, 0)]
    const margin = 0.35
    const ceiling = H / 2 + RAIL + margin
    for (const spec of specs) {
      const middle = spec.y - spec.level * H - H / 2
      for (const material of MATERIAL_TYPES) {
        for (let edit = NO_EDIT; edit < 512; edit++) {
          if (!isValidEdit(spec.type, edit)) continue
          const points = pieceModel(spec, edit, material).flatMap(({ front, back }) => [...front, ...back])
          expect(points.length).toBeGreaterThan(0)
          const outside = points.some(({ x, y, z }) =>
            !(Math.abs(x) <= T / 2 + margin && Math.abs(z) <= T / 2 + margin && middle + y <= ceiling && middle + y >= -H / 2 - margin))
          expect(outside, `${spec.type} ${edit} ${material}`).toBe(false)
        }
      }
    }
  })

  it('a un battant à la taille de l\'ouverture', () => {
    const { left, right, top, bottom } = doorRect(1)
    for (const material of MATERIAL_TYPES) {
      const points = doorModel(wallSpec(0, 0, 0, 0), 1, material).flatMap(({ front, back }) => [...front, ...back])
      expect(points.length).toBeGreaterThan(0)
      for (const { x, y } of points) {
        expect(x).toBeGreaterThan(-0.05)
        expect(x).toBeLessThan(right - left)
        expect(y).toBeGreaterThan(-0.05)
        expect(y).toBeLessThan(top - bottom)
      }
    }
  })
})
