import { beforeEach, describe, expect, it } from 'vitest'
import { floorSpec, rampSpec, roofSpec, wallSpec, type PieceSpec } from '../../app/game/build/BuildGrid'
import { encodeRampRoute, isValidEdit, maskOf, NO_EDIT, WALL_DOOR, WALL_WINDOW } from '../../app/game/build/Edit'
import { jointsOf } from '../../app/game/build/Joints'
import { isAnchored, StructureGraph, type Collapse } from '../../app/game/build/Structure'

const shareJoint = (a: string[], b: string[]) => a.some((joint) => b.includes(joint))
const connected = (a: PieceSpec, editA: number, b: PieceSpec, editB = NO_EDIT) => shareJoint(jointsOf(a, editA), jointsOf(b, editB))
const fallen = (collapsed: readonly Collapse[]) => collapsed.map(({ key }) => key).sort()

describe('jointsOf', () => {
  it('relie un mur posé sur le bord d\'un sol', () => {
    expect(shareJoint(jointsOf(floorSpec(0, 1, 0)), jointsOf(wallSpec(0, 1, 0, 0)))).toBe(true)
  })

  it('relie un sol posé sur le haut d\'un mur', () => {
    expect(shareJoint(jointsOf(wallSpec(0, 0, 0, 3)), jointsOf(floorSpec(0, 1, 0)))).toBe(true)
  })

  it('relie deux murs empilés et deux murs en coin', () => {
    expect(shareJoint(jointsOf(wallSpec(0, 0, 0, 0)), jointsOf(wallSpec(0, 1, 0, 0)))).toBe(true)
    expect(shareJoint(jointsOf(wallSpec(0, 0, 0, 0)), jointsOf(wallSpec(0, 0, 0, 3)))).toBe(true)
  })

  it('relie deux rampes qui se suivent', () => {
    expect(shareJoint(jointsOf(rampSpec(0, 0, -1, 0)), jointsOf(rampSpec(0, 1, -2, 0)))).toBe(true)
  })

  it('relie une rampe au mur posé contre son côté, quel que soit son sens', () => {
    expect(shareJoint(jointsOf(rampSpec(0, 1, 0, 0)), jointsOf(wallSpec(0, 1, 0, 1)))).toBe(true)
    expect(shareJoint(jointsOf(rampSpec(0, 1, 0, 2)), jointsOf(wallSpec(0, 1, 0, 3)))).toBe(true)
    expect(shareJoint(jointsOf(rampSpec(0, 1, 0, 1)), jointsOf(wallSpec(0, 1, 0, 0)))).toBe(true)
  })

  it('relie deux rampes parallèles qui montent dans le même sens', () => {
    expect(shareJoint(jointsOf(rampSpec(0, 1, 0, 0)), jointsOf(rampSpec(1, 1, 0, 0)))).toBe(true)
  })

  it('ne relie pas deux rampes voisines de sens différents (contact par un coin seulement)', () => {
    const ramp = rampSpec(0, 1, 0, 0)
    expect(shareJoint(jointsOf(ramp), jointsOf(rampSpec(1, 1, 0, 2)))).toBe(false)
    expect(shareJoint(jointsOf(ramp), jointsOf(rampSpec(1, 1, 0, 3)))).toBe(false)
    expect(shareJoint(jointsOf(ramp), jointsOf(rampSpec(1, 1, 0, 1)))).toBe(false)
  })

  it('relie un toit au haut des murs et au sommet d\'une rampe', () => {
    const roof = roofSpec(0, 1, 0)
    expect(shareJoint(jointsOf(roof), jointsOf(wallSpec(0, 0, 0, 0)))).toBe(true)
    expect(shareJoint(jointsOf(roof), jointsOf(rampSpec(0, 0, 1, 0)))).toBe(true)
    expect(shareJoint(jointsOf(roof), jointsOf(floorSpec(0, 1, 0)))).toBe(true)
  })

  it('ne relie pas deux sols éloignés ni deux sols d\'étages différents', () => {
    expect(shareJoint(jointsOf(floorSpec(0, 1, 0)), jointsOf(floorSpec(2, 1, 0)))).toBe(false)
    expect(shareJoint(jointsOf(floorSpec(0, 1, 0)), jointsOf(floorSpec(0, 2, 0)))).toBe(false)
  })

  it('identifie les pièces posées sur le terrain', () => {
    expect(isAnchored(wallSpec(0, 0, 0, 0))).toBe(true)
    expect(isAnchored(floorSpec(0, 1, 0))).toBe(false)
  })
})

describe('jointures d\'une pièce éditée', () => {
  const wall = wallSpec(0, 0, 0, 0)
  const above = floorSpec(0, 1, 0)

  it('sont celles de la pièce entière sans édition', () => {
    for (const spec of [wall, wallSpec(0, 1, 0, 3), above]) {
      expect(new Set(jointsOf(spec, NO_EDIT)).size).toBe(spec.type === 'wall' ? 6 : 4)
    }
  })

  it('un mur percé, une arche ou un triangle portent encore l\'étage du dessus', () => {
    for (const edit of [WALL_WINDOW, WALL_DOOR, maskOf(0, 1, 2, 4), maskOf(1, 2, 4, 5), maskOf(5, 7, 8)]) {
      expect(connected(wall, edit, above), String(edit)).toBe(true)
    }
  })

  it('un mur coupé en hauteur ne porte plus que ce qu\'il touche', () => {
    for (const edit of [maskOf(6, 7, 8), maskOf(3, 4, 5, 6, 7, 8), maskOf(1, 4, 6, 7, 8)]) {
      expect(connected(wall, edit, above), String(edit)).toBe(false)
      expect(connected(wall, edit, floorSpec(0, 0, 0))).toBe(true)
      expect(connected(wall, edit, wallSpec(0, 0, 0, 3))).toBe(true)
    }
  })

  it('un mur étroit ne touche plus son voisin du côté coupé', () => {
    const left = maskOf(1, 2, 4, 5, 7, 8) // il reste l'ouest
    expect(connected(wall, left, wallSpec(0, 0, 0, 1))).toBe(true)
    expect(connected(wall, left, wallSpec(0, 0, 0, 3))).toBe(false)
  })

  it('un sol coupé lâche les voisins de son côté vide', () => {
    const west = maskOf(1, 3) // il reste l'ouest
    expect(connected(above, west, floorSpec(-1, 1, 0))).toBe(true)
    expect(connected(above, west, floorSpec(1, 1, 0))).toBe(false)
    expect(connected(above, west, floorSpec(0, 1, -1))).toBe(true)
  })

  it('une rampe tournée suit son nouveau sens', () => {
    const ramp = rampSpec(0, 1, 0, 0)
    const east = encodeRampRoute(ramp, { kind: 'full', dir: 3 })!
    const [north, eastern] = [rampSpec(0, 2, -1, 0), rampSpec(1, 2, 0, 3)]
    expect([connected(ramp, NO_EDIT, north), connected(ramp, NO_EDIT, eastern)]).toEqual([true, false])
    expect([connected(ramp, east, north), connected(ramp, east, eastern)]).toEqual([false, true])
    expect(new Set(jointsOf(ramp, east))).toEqual(new Set(jointsOf(rampSpec(0, 1, 0, 3))))
  })

  it('un demi-escalier ne s\'appuie que sur le mur qu\'il longe', () => {
    const ramp = rampSpec(0, 1, 0, 0)
    const west = encodeRampRoute(ramp, { kind: 'narrow', path: [2, 0] })!
    expect(connected(ramp, west, wallSpec(0, 1, 0, 1))).toBe(true)
    expect(connected(ramp, west, wallSpec(0, 1, 0, 3))).toBe(false)
  })

  it('un toit relevé en pente touche le haut du mur de devant et la rampe voisine', () => {
    const roof = roofSpec(0, 1, 0)
    const slope = maskOf(0, 1) // bord nord relevé
    expect(connected(roof, slope, floorSpec(0, 2, -1))).toBe(true)
    expect(connected(roof, slope, rampSpec(1, 1, 0, 0))).toBe(true)
    expect(connected(roof, slope, floorSpec(0, 1, -1))).toBe(false)
    expect(connected(roof, slope, wallSpec(0, 0, 0, 2))).toBe(true)
  })

  it('aucune forme ne perd toutes ses jointures', () => {
    for (const spec of [wall, above, rampSpec(0, 1, 0, 2), roofSpec(0, 1, 0)]) {
      for (let edit = 0; edit < 512; edit++) {
        if (isValidEdit(spec.type, edit)) expect(jointsOf(spec, edit).length).toBeGreaterThan(0)
      }
    }
  })
})

describe('StructureGraph', () => {
  let graph: StructureGraph

  beforeEach(() => {
    graph = new StructureGraph()
  })

  it('accepte une pièce posée au sol', () => {
    expect(graph.isSupported(wallSpec(0, 0, 0, 0))).toBe(true)
  })

  it('refuse une pièce en l\'air sans appui', () => {
    expect(graph.isSupported(floorSpec(0, 1, 0))).toBe(false)
    expect(graph.isSupported(wallSpec(5, 2, 5, 1))).toBe(false)
  })

  it('accepte une pièce qui touche une construction existante', () => {
    graph.add(wallSpec(0, 0, 0, 0))
    expect(graph.isSupported(floorSpec(0, 1, 0))).toBe(true)
    expect(graph.isSupported(floorSpec(0, 1, -1))).toBe(true)
  })

  it('refuse un toit sans murs et l\'accepte sur une boîte de murs', () => {
    const roof = roofSpec(0, 1, 0)
    expect(graph.isSupported(roof)).toBe(false)
    graph.add(wallSpec(0, 0, 0, 0))
    expect(graph.isSupported(roof)).toBe(true)
  })

  it('fait s\'effondrer ce qui ne tient plus quand on retire le support', () => {
    const wall = wallSpec(0, 0, 0, 0)
    const floor = floorSpec(0, 1, 0)
    const upperWall = wallSpec(0, 1, 0, 2)
    graph.add(wall)
    graph.add(floor)
    graph.add(upperWall)

    const collapsed = graph.remove(wall.key)

    expect(fallen(collapsed)).toEqual([floor.key, upperWall.key].sort())
    expect(graph.size).toBe(0)
  })

  it('garde une pièce qui reste reliée au sol par un autre chemin', () => {
    const left = wallSpec(0, 0, 0, 1)
    const right = wallSpec(0, 0, 0, 3)
    const roof = floorSpec(0, 1, 0)
    graph.add(left)
    graph.add(right)
    graph.add(roof)

    expect(graph.remove(left.key)).toEqual([])
    expect(graph.has(roof.key)).toBe(true)
  })

  it('refuse une rampe en hauteur posée à côté d\'une autre dans un autre sens', () => {
    const climb = [rampSpec(0, 0, -1, 0), rampSpec(0, 1, -2, 0)]
    climb.forEach((ramp) => graph.add(ramp))
    expect(graph.isSupported(rampSpec(1, 1, -2, 3))).toBe(false)
    expect(graph.isSupported(rampSpec(1, 1, -2, 0))).toBe(true)
  })

  it('effondre toute une montée de rampes quand on coupe la première', () => {
    const ramps = [rampSpec(0, 0, -1, 0), rampSpec(0, 1, -2, 0), rampSpec(0, 2, -3, 0)]
    for (const ramp of ramps) {
      expect(graph.isSupported(ramp)).toBe(true)
      graph.add(ramp)
    }
    expect(fallen(graph.remove(ramps[0]!.key))).toEqual([ramps[1]!.key, ramps[2]!.key].sort())
  })

  it('fait tomber par vagues, de voisin en voisin', () => {
    const base = wallSpec(0, 0, 0, 0)
    const chain = [floorSpec(0, 1, 0), floorSpec(1, 1, 0), floorSpec(2, 1, 0)]
    for (const spec of [base, ...chain]) graph.add(spec)
    expect(graph.remove(base.key)).toEqual(chain.map(({ key }, i) => ({ key, wave: i + 1 })))
  })

  it('ne fait tomber que la partie coupée du sol', () => {
    const [left, right] = [wallSpec(0, 0, 0, 0), wallSpec(2, 0, 0, 0)]
    const bridge = [floorSpec(0, 1, 0), floorSpec(1, 1, 0), floorSpec(2, 1, 0)]
    for (const spec of [left, right, ...bridge, wallSpec(1, 1, 0, 2)]) graph.add(spec)
    expect(fallen(graph.remove(bridge[1]!.key))).toEqual([wallSpec(1, 1, 0, 2).key])
    expect(graph.has(bridge[0]!.key) && graph.has(bridge[2]!.key)).toBe(true)
  })

  it('une édition peut faire tomber ce qui était porté', () => {
    const wall = wallSpec(0, 0, 0, 0)
    const floor = floorSpec(0, 1, 0)
    graph.add(wall)
    graph.add(floor)
    expect(graph.reshape(wall.key, WALL_DOOR)).toEqual([])
    expect(graph.reshape(wall.key, maskOf(6, 7, 8))).toEqual([{ key: floor.key, wave: 1 }])
    expect(graph.has(wall.key)).toBe(true)
    expect(graph.isSupported(floor)).toBe(false)
    // Refermer le mur permet de reconstruire dessus.
    graph.reshape(wall.key, NO_EDIT)
    expect(graph.isSupported(floor)).toBe(true)
  })

  it('une pièce éditée tombe elle-même si elle lâche son seul appui', () => {
    const support = wallSpec(0, 0, 0, 3)
    const floor = floorSpec(0, 1, 0)
    graph.add(support)
    graph.add(floor)
    expect(graph.reshape(floor.key, maskOf(1, 3))).toEqual([{ key: floor.key, wave: 0 }])
  })

  it('ne renvoie rien pour une pièce inconnue et vide tout avec clear()', () => {
    expect(graph.remove('inconnue')).toEqual([])
    graph.add(wallSpec(0, 0, 0, 0))
    graph.clear()
    expect(graph.size).toBe(0)
  })
})
