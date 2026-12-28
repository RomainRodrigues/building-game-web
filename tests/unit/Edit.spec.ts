import { describe, expect, it } from 'vitest'
import { rampSpec, type Dir } from '../../app/game/build/BuildGrid'
import {
  decodeRampRoute,
  doorColumn,
  editGrid,
  encodeRampRoute,
  hasTile,
  isValidEdit,
  maskOf,
  NO_EDIT,
  rampExitDir,
  rotateRampRoute,
  tileAt,
  WALL_DOOR,
  WALL_EDITS,
  WALL_WINDOW,
  wallShape,
  withTile,
  type RampRoute,
  type WallShape,
} from '../../app/game/build/Edit'

describe('masques', () => {
  it('manipulent les tuiles une à une', () => {
    expect(WALL_DOOR).toBe(maskOf(1, 4))
    expect(hasTile(WALL_DOOR, 1)).toBe(true)
    expect(hasTile(WALL_DOOR, 7)).toBe(false)
    expect(withTile(WALL_DOOR, 1, false)).toBe(WALL_WINDOW)
  })
})

describe('grilles', () => {
  it('donnent la tuile sous un point', () => {
    const wall = editGrid('wall')
    expect(tileAt(wall, 0.5, 0.1)).toBe(1)
    expect(tileAt(wall, 1.01, -0.01)).toBe(2)
    expect(tileAt(editGrid('floor'), 0.2, 0.9)).toBe(2)
  })

  it('font un anneau de huit tuiles pour une rampe, vide au milieu', () => {
    const ramp = editGrid('ramp')
    expect(tileAt(ramp, 0.5, 0.5)).toBeNull()
    const centers = [0.2, 0.5, 0.8]
    const tiles = centers.flatMap((t) => centers.map((s) => tileAt(ramp, s, t)))
    expect(tiles).toEqual([0, 1, 2, 3, null, 5, 6, 7, 8])
  })
})

describe('formes de mur', () => {
  it('n\'accepte que les formes du catalogue, sur les 512 sélections possibles', () => {
    expect(new Set(WALL_EDITS).size).toBe(27)
    const accepted = Array.from({ length: 512 }, (_, mask) => mask).filter((mask) => isValidEdit('wall', mask))
    expect(accepted).toHaveLength(WALL_EDITS.length + 1) // et le mur entier
  })

  it('reconnaît chaque forme de la référence, par ses tuiles retirées', () => {
    const cases: readonly (readonly [readonly number[], WallShape])[] = [
      [[4], { kind: 'pierced', windows: [1], door: null, half: false }],
      [[3, 5], { kind: 'pierced', windows: [0, 2], door: null, half: false }],
      [[1, 4], { kind: 'pierced', windows: [], door: 1, half: false }],
      [[2, 5, 6, 7, 8], { kind: 'pierced', windows: [], door: 2, half: true }],
      [[2, 3, 5], { kind: 'pierced', windows: [0], door: 2, half: false }],
      [[6, 7, 8], { kind: 'block', width: 'full', height: 'half', col: 0 }],
      [[3, 4, 5, 6, 7, 8], { kind: 'block', width: 'full', height: 'low', col: 0 }],
      [[2, 3, 4, 5, 6, 7, 8], { kind: 'block', width: 'half', height: 'low', col: 0 }],
      [[1, 2, 4, 5, 7, 8], { kind: 'block', width: 'narrow', height: 'full', col: 0 }],
      [[1, 2, 4, 5, 6, 7, 8], { kind: 'block', width: 'half', height: 'half', col: 0 }],
      [[5, 7, 8], { kind: 'triangle', col: 2, row: 2 }],
      [[0, 1, 2, 4], { kind: 'arch' }],
      [[1, 2, 4, 5], { kind: 'halfArch', col: 0 }],
    ]
    for (const [tiles, shape] of cases) expect(wallShape(maskOf(...tiles)), tiles.join()).toEqual(shape)
  })

  it('refuse tout le reste', () => {
    const refused = [[0], [1], [6], [7], [4, 7], [0, 8], [1, 3, 5], [0, 1, 2], [2, 4, 6], [0, 1, 2, 3, 4, 6], [0, 1, 2, 3, 4, 5, 6, 7, 8]]
    for (const tiles of refused) expect(isValidEdit('wall', maskOf(...tiles)), tiles.join()).toBe(false)
  })

  it('a pour chaque forme son image dans un miroir', () => {
    const mirror = (mask: number) => maskOf(...Array.from({ length: 9 }, (_, i) => i).filter((i) => hasTile(mask, i))
      .map((i) => Math.floor(i / 3) * 3 + 2 - (i % 3)))
    for (const mask of WALL_EDITS) expect(isValidEdit('wall', mirror(mask))).toBe(true)
  })

  it('dit où est la porte', () => {
    expect(doorColumn('wall', WALL_DOOR)).toBe(1)
    expect(doorColumn('wall', maskOf(0, 3, 6, 7, 8))).toBe(0)
    expect(doorColumn('wall', WALL_WINDOW)).toBeNull()
    expect(doorColumn('floor', WALL_DOOR)).toBeNull()
  })
})

describe('sol et toit', () => {
  it('gardent au moins une tuile', () => {
    for (const type of ['floor', 'roof'] as const) {
      expect(isValidEdit(type, 0b0111)).toBe(true)
      expect(isValidEdit(type, 0b1111)).toBe(false)
      expect(isValidEdit(type, 1 << 4)).toBe(false)
      expect(isValidEdit(type, -1)).toBe(false)
    }
  })
})

describe('trajet d\'un escalier', () => {
  const north = rampSpec(0, 0, 0, 0)

  it('code et décode les 28 formes possibles', () => {
    const seen = new Set<string>()
    for (let code = 1; isValidEdit('ramp', code); code++) {
      const route = decodeRampRoute(north, code)
      seen.add(JSON.stringify(route))
      // Seule la forme d'origine se code autrement : par l'absence d'édition.
      const original = route.kind === 'full' && route.dir === north.dir
      expect(encodeRampRoute(north, route)).toBe(original ? NO_EDIT : code)
    }
    expect(seen.size).toBe(4 + 8 + 8 + 8)
  })

  it('refuse un trajet trop court, en diagonale ou qui repasse au même endroit', () => {
    for (const path of [[], [2], [2, 1], [2, 0, 2], [0, 1, 3, 2, 0]]) {
      expect(encodeRampRoute(north, { kind: 'narrow', path })).toBeNull()
    }
  })

  it('donne le sens d\'arrivée en haut', () => {
    expect(rampExitDir({ kind: 'full', dir: 3 })).toBe(3)
    expect(rampExitDir({ kind: 'narrow', path: [2, 0] })).toBe(0)
    expect(rampExitDir({ kind: 'narrow', path: [2, 0, 1] })).toBe(3)
    expect(rampExitDir({ kind: 'narrow', path: [2, 0, 1, 3] })).toBe(2)
  })

  it('tourne d\'un quart de tour, et revient au départ en quatre fois', () => {
    const routes: RampRoute[] = [{ kind: 'full', dir: 1 }, { kind: 'narrow', path: [2, 0, 1] }]
    for (const route of routes) {
      expect(rampExitDir(rotateRampRoute(route))).toBe(((rampExitDir(route) + 1) % 4) as Dir)
      let turned = route
      for (let i = 0; i < 4; i++) turned = rotateRampRoute(turned)
      expect(turned).toEqual(route)
    }
  })
})
