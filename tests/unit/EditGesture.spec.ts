import { describe, expect, it } from 'vitest'
import { CONFIG } from '../../app/game/config'
import { floorSpec, rampSpec, roofSpec, wallSpec, type PieceSpec } from '../../app/game/build/BuildGrid'
import { decodeRampRoute, maskOf, NO_EDIT, WALL_DOOR, WALL_WINDOW } from '../../app/game/build/Edit'
import { createGesture, type EditGesture } from '../../app/game/build/EditGesture'
import { editSurface, editTarget, pickSurface, type EditedPiece, type SurfaceHit } from '../../app/game/build/EditSurface'

/** Clic maintenu passant par toutes ces tuiles. */
function stroke(gesture: EditGesture, first: number, ...others: readonly number[]) {
  gesture.press(first)
  for (const tile of others) gesture.drag(tile)
}

describe('mur, sol, toit', () => {
  const wall = wallSpec(0, 0, 0, 0)

  it('dessine une porte en glissant, puis la referme', () => {
    const gesture = createGesture(wall, NO_EDIT)
    stroke(gesture, 4, 1)
    expect(gesture.code).toBe(WALL_DOOR)
    stroke(gesture, 1, 4)
    expect(gesture.code).toBe(NO_EDIT)
  })

  it('ne décoche pas une tuile en repassant dessus', () => {
    const gesture = createGesture(wall, NO_EDIT)
    stroke(gesture, 4, 1, 4)
    expect(gesture.code).toBe(WALL_DOOR)
  })

  it('refuse une forme hors catalogue sans perdre le dessin', () => {
    const gesture = createGesture(wall, NO_EDIT)
    stroke(gesture, 0)
    expect(gesture.code).toBeNull()
    expect(gesture.isSelected(0)).toBe(true)
    stroke(gesture, 3)
    expect(gesture.code).toBe(maskOf(0, 3))
  })

  it('part de l\'édition existante, et s\'efface', () => {
    const gesture = createGesture(wall, WALL_WINDOW)
    expect(gesture.isSelected(4)).toBe(true)
    gesture.reset()
    expect(gesture.code).toBe(NO_EDIT)
    expect(gesture.rotate()).toBe(false)
  })

  it('coche les quarts d\'un sol et les coins d\'un toit', () => {
    for (const spec of [floorSpec(0, 0, 0), roofSpec(0, 0, 0)]) {
      const gesture = createGesture(spec, NO_EDIT)
      stroke(gesture, 2, 3)
      expect(gesture.code).toBe(maskOf(2, 3))
    }
  })
})

/*
 * Tuiles d'une rampe, vues de dessus (nord en haut) :
 *     0 1 2
 *     3   5
 *     6 7 8
 */
describe('rampe', () => {
  const ramp = rampSpec(0, 0, 0, 0) // monte vers le nord
  const route = (gesture: EditGesture) => gesture.code === null ? null : decodeRampRoute(ramp, gesture.code)
  const drawn = (...tiles: readonly [number, ...number[]]) => {
    const gesture = createGesture(ramp, NO_EDIT)
    stroke(gesture, ...tiles)
    return gesture
  }

  it('est pleine largeur d\'un milieu de côté à celui d\'en face', () => {
    for (const [from, to, dir] of [[1, 7, 2], [7, 1, 0], [3, 5, 3], [5, 3, 1]] as const) {
      expect(route(drawn(from, to))).toEqual({ kind: 'full', dir })
    }
  })

  it('l\'est aussi en diagonale, vers un milieu voisin : seul le départ donne le sens', () => {
    for (const to of [3, 5]) expect(route(drawn(1, to))).toEqual({ kind: 'full', dir: 2 })
    // Le réticule peut mordre sur le coin entre les deux.
    expect(route(drawn(1, 0, 3))).toEqual({ kind: 'full', dir: 2 })
    // De retour au départ, plus rien n'est choisi.
    expect(route(drawn(1, 3, 1))).toBeNull()
  })

  it('depuis un coin : 2 coins font un demi-escalier, 3 un L, 4 un U', () => {
    const gesture = drawn(6, 0)
    expect(route(gesture)).toEqual({ kind: 'narrow', path: [2, 0] })
    gesture.drag(2)
    expect(route(gesture)).toEqual({ kind: 'narrow', path: [2, 0, 1] })
    gesture.drag(8)
    expect(route(gesture)).toEqual({ kind: 'narrow', path: [2, 0, 1, 3] })
    // Le trajet ne se referme pas sur lui-même.
    expect(gesture.drag(6)).toBe(false)
    // Revenir en arrière le raccourcit.
    gesture.drag(2)
    expect(route(gesture)).toEqual({ kind: 'narrow', path: [2, 0, 1] })
  })

  it('depuis un coin, les petites tuiles ne comptent pas : le trajet reste toujours complet', () => {
    const gesture = drawn(6, 0)
    for (const side of [3, 1, 5, 7]) {
      expect(gesture.drag(side)).toBe(false)
      expect(route(gesture)).toEqual({ kind: 'narrow', path: [2, 0] })
    }
    expect(route(drawn(6, 3, 0, 1, 2, 5))).toEqual({ kind: 'narrow', path: [2, 0, 1] })
    // Relâcher sur la petite tuile qui suit le départ : rien n'est encore choisi.
    expect(drawn(6, 3).isSelected(3)).toBe(false)
  })

  it('n\'accepte aucun tracé interdit, quel que soit le geste', () => {
    const tiles = [0, 1, 2, 3, 5, 6, 7, 8]
    for (const a of tiles) {
      for (const b of tiles) {
        for (const c of tiles) {
          const dragged = drawn(a, b, c)
          const clicked = createGesture(ramp, NO_EDIT)
          for (const tile of [a, b, c]) stroke(clicked, tile)
          for (const gesture of [dragged, clicked]) {
            // Incomplet seulement s'il n'y a qu'une tuile.
            const count = tiles.filter((tile) => gesture.isSelected(tile)).length
            expect(gesture.code !== null || count === 1, [a, b, c].join()).toBe(true)
          }
        }
      }
    }
  })

  it('ne traverse pas la case en diagonale', () => {
    expect(drawn(6, 2).code).toBeNull()
    expect(route(drawn(6, 2, 0))).toEqual({ kind: 'narrow', path: [2, 0] })
  })

  it('se dessine aussi au clic, avec ou sans les petites tuiles', () => {
    for (const tiles of [[6, 0, 2], [6, 3, 0, 1, 2]]) {
      const gesture = createGesture(ramp, NO_EDIT)
      for (const tile of tiles) stroke(gesture, tile)
      expect(route(gesture)).toEqual({ kind: 'narrow', path: [2, 0, 1] })
      // Un coin déjà parcouru commence un nouveau trajet.
      stroke(gesture, 6)
      expect(gesture.isSelected(2)).toBe(false)
    }
  })

  it('un glissé entre deux petites tuiles remplace un trajet de coins', () => {
    const gesture = drawn(6, 0)
    stroke(gesture, 7, 1)
    expect(route(gesture)).toEqual({ kind: 'full', dir: 0 })
  })

  it('remplace l\'ancien dessin par un nouveau tracé', () => {
    const gesture = drawn(6, 3, 0)
    stroke(gesture, 2, 5, 8)
    expect(route(gesture)).toEqual({ kind: 'narrow', path: [1, 3] })
  })

  it('montre le trajet et le sens de la montée', () => {
    const shown = (gesture: EditGesture) => [0, 1, 2, 3, 5, 6, 7, 8].filter((tile) => gesture.isSelected(tile))
    const arrows = (gesture: EditGesture) => [1, 3, 5, 7].map((tile) => gesture.arrowAt(tile))
    const whole = createGesture(ramp, NO_EDIT)
    expect(shown(whole)).toEqual([0, 1, 2, 6, 7, 8])
    expect(arrows(whole)).toEqual([0, null, null, 0])
    const turn = drawn(6, 3, 0, 1, 2)
    expect(shown(turn)).toEqual([0, 1, 2, 3, 6])
    expect(arrows(turn)).toEqual([3, 0, null, null])
    // Trajet incomplet : une petite tuile indique déjà où l'on va.
    expect(arrows(drawn(6))).toEqual([null, null, null, null])
    expect(arrows(drawn(7))).toEqual([null, null, null, 0])
  })

  it('tourne d\'un quart de tour, et retrouve sa forme d\'origine en l\'effaçant', () => {
    const gesture = createGesture(ramp, NO_EDIT)
    expect(gesture.rotate()).toBe(true)
    expect(route(gesture)).toEqual({ kind: 'full', dir: 1 })
    gesture.reset()
    expect(gesture.code).toBe(NO_EDIT)
  })
})

describe('plan de dessin', () => {
  const hit: SurfaceHit = { s: 0, t: 0, distance: 0 }
  /** Vise un point donné de la grille depuis `from` et vérifie qu'on le retrouve. */
  const aimAt = (spec: PieceSpec, s: number, t: number, from: { x: number, y: number, z: number }) => {
    const surface = editSurface(spec)
    const { origin, u, v } = surface
    const along = (axis: 'x' | 'y' | 'z') => origin[axis] + s * u[axis] + t * v[axis] - from[axis]
    const [x, y, z] = [along('x'), along('y'), along('z')]
    const length = Math.hypot(x, y, z)
    return { found: pickSurface(surface, from, { x: x / length, y: y / length, z: z / length }, 20, hit), length }
  }

  it('retrouve le point visé sur chaque type de pièce', () => {
    const from = { x: 2, y: 1.7, z: 3 }
    for (const spec of [wallSpec(0, 0, 0, 0), wallSpec(0, 0, 0, 3), floorSpec(0, 0, 0), roofSpec(0, 1, 0), rampSpec(0, 0, 0, 1)]) {
      const { found, length } = aimAt(spec, 0.8, 0.3, from)
      expect(found, spec.type).toBe(true)
      expect(hit.s).toBeCloseTo(0.8)
      expect(hit.t).toBeCloseTo(0.3)
      expect(hit.distance).toBeCloseTo(length)
    }
  })

  it('est à plat, juste au-dessus du bas de la case, pour tout sauf un mur', () => {
    for (const spec of [floorSpec(0, 1, 0), roofSpec(0, 1, 0), rampSpec(0, 1, 0, 1)]) {
      const { origin, u, v } = editSurface(spec)
      expect(u.y).toBe(0)
      expect(v.y).toBe(0)
      expect(origin.y).toBeGreaterThan(CONFIG.build.height)
      expect(origin.y).toBeLessThan(CONFIG.build.height + 0.3)
    }
  })

  it('ignore un point hors de la pièce', () => {
    expect(aimAt(wallSpec(0, 0, 0, 0), 1.2, 0.5, { x: 2, y: 1.7, z: 3 }).found).toBe(false)
  })
})

describe('pièce à éditer', () => {
  const piece = (spec: PieceSpec): EditedPiece => ({ spec, surface: editSurface(spec) })
  const floor = piece(floorSpec(0, 0, -1))
  const ramp = piece(rampSpec(0, 0, -1, 0))
  const wall = piece(wallSpec(0, 0, 0, 0))
  const from = { x: 2.5, y: 1.7, z: 2.5 }
  /** Regard vers le sol de la case de devant, à 5,3 m. */
  const down = { x: 0, y: -1.7 / 5.28, z: -5 / 5.28 }
  const target = (seen: EditedPiece | null, ...edited: readonly EditedPiece[]) => editTarget(seen, edited, from, down, 5.2)

  it('est celle qu\'on voit : le sol passe avant le vide d\'un escalier ou d\'un toit édité', () => {
    expect(target(floor, ramp)).toBe(floor)
    expect(target(floor, piece(roofSpec(0, 0, -1)))).toBe(floor)
    expect(target(ramp, ramp)).toBe(ramp)
  })

  it('se trouve dans le vide de sa case quand il n\'y a rien d\'autre à éditer', () => {
    expect(target(null, ramp)).toBe(ramp)
    expect(target(null)).toBeNull()
  })

  it('est le mur ou le sol dont on vise le trou, le plus proche d\'abord', () => {
    expect(target(floor, wall)).toBe(wall)
    expect(target(null, floor, wall)).toBe(wall)
    // Hors de portée, derrière ce qu'on voit.
    expect(editTarget(floor, [wall], from, down, 2)).toBe(floor)
  })
})
