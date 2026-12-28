import { describe, expect, it } from 'vitest'
import { CONFIG } from '../../app/game/config'
import { floorSpec, rampSpec, roofSpec, wallSpec, type PieceSpec } from '../../app/game/build/BuildGrid'
import { encodeRampRoute, maskOf, NO_EDIT, WALL_DOOR, WALL_WINDOW } from '../../app/game/build/Edit'
import type { DoorState } from '../../app/game/build/PieceShapes'
import { liftHeightAfterPlacing, pushOut, walkableSurfaceY } from '../../app/game/build/PieceSurface'

const { tile: T, height: H, thickness: TH, roofHeight: ROOF_H } = CONFIG.build
const { radius, height } = CONFIG.player

describe('walkableSurfaceY', () => {
  it('renvoie le dessus d\'un sol, sauf dans ses trous', () => {
    const floor = floorSpec(0, 1, 0)
    expect(walkableSurfaceY(floor, NO_EDIT, floor.x, floor.z)).toBeCloseTo(H + TH / 2)
    expect(walkableSurfaceY(floor, maskOf(0), floor.x - 1, floor.z - 1)).toBeNull()
    expect(walkableSurfaceY(floor, maskOf(0), floor.x + 1, floor.z - 1)).toBeCloseTo(H + TH / 2)
  })

  it('suit l\'arrondi d\'un quart de sol, et le biais d\'une passerelle', () => {
    const floor = floorSpec(0, 1, 0)
    const at = (edit: number, dx: number, dz: number) => walkableSurfaceY(floor, edit, floor.x + dx, floor.z + dz)
    // Seul le quart nord-ouest reste, centré sur le coin de la case.
    const corner = maskOf(1, 2, 3)
    expect(at(corner, -T / 2 + 0.1, -T / 2 + 0.1)).not.toBeNull()
    expect(at(corner, -0.1, -0.1)).toBeNull()
    // Du coin nord-ouest au coin sud-est, en passant par le milieu.
    const bridge = maskOf(1, 2)
    expect(at(bridge, 0.8, -0.8)).not.toBeNull()
    expect(at(bridge, T / 2 - 0.3, -T / 2 + 0.3)).toBeNull()
  })

  it('renvoie null hors de la pièce ou pour un mur', () => {
    const floor = floorSpec(0, 0, 0)
    expect(walkableSurfaceY(floor, NO_EDIT, floor.x + T, floor.z)).toBeNull()
    const wall = wallSpec(0, 0, 0, 0)
    expect(walkableSurfaceY(wall, NO_EDIT, wall.x, wall.z)).toBeNull()
  })

  it('suit la pente d\'une rampe, dans son sens édité', () => {
    const ramp = rampSpec(0, 0, 0, 0) // monte vers -Z
    expect(walkableSurfaceY(ramp, NO_EDIT, ramp.x, T)).toBeCloseTo(TH)
    expect(walkableSurfaceY(ramp, NO_EDIT, ramp.x, 0)).toBeCloseTo(H + TH)
    const flipped = encodeRampRoute(ramp, { kind: 'full', dir: 2 })!
    expect(walkableSurfaceY(ramp, flipped, ramp.x, T)).toBeCloseTo(H + TH)
    expect(walkableSurfaceY(ramp, flipped, ramp.x, 0)).toBeCloseTo(TH)
  })

  it('laisse vide l\'autre moitié d\'un demi-escalier, et le quart libre d\'un L', () => {
    const ramp = rampSpec(0, 0, 0, 0)
    const half = encodeRampRoute(ramp, { kind: 'narrow', path: [2, 0] })!
    expect(walkableSurfaceY(ramp, half, 1, T / 2)).toBeCloseTo(H / 2 + TH)
    expect(walkableSurfaceY(ramp, half, T - 1, T / 2)).toBeNull()

    const corner = encodeRampRoute(ramp, { kind: 'narrow', path: [2, 0, 1] })!
    expect(walkableSurfaceY(ramp, corner, 1, T)).toBeCloseTo(TH) // bas de la première volée
    expect(walkableSurfaceY(ramp, corner, 1, 1)).toBeCloseTo(H / 2 + TH) // palier
    expect(walkableSurfaceY(ramp, corner, T, 1)).toBeCloseTo(H + TH) // haut de la seconde
    expect(walkableSurfaceY(ramp, corner, T - 1, T - 1)).toBeNull()
  })

  it('suit la pyramide d\'un toit, puis ses coins relevés', () => {
    const roof = roofSpec(0, 1, 0)
    expect(walkableSurfaceY(roof, NO_EDIT, roof.x, roof.z)).toBeCloseTo(H + ROOF_H)
    expect(walkableSurfaceY(roof, NO_EDIT, roof.x + T / 2, roof.z)).toBeCloseTo(H)
    expect(walkableSurfaceY(roof, NO_EDIT, roof.x + T / 4, roof.z - T / 4)).toBeCloseTo(H + ROOF_H / 2)
    // Deux coins nord relevés : une pente qui monte vers le nord.
    expect(walkableSurfaceY(roof, maskOf(0, 1), roof.x, 0)).toBeCloseTo(2 * H)
    expect(walkableSurfaceY(roof, maskOf(0, 1), roof.x, T)).toBeCloseTo(H)
  })
})

describe('liftHeightAfterPlacing', () => {
  const ramp = rampSpec(0, 0, 0, 0) // monte vers -Z, de z = T (bas) à z = 0 (haut)

  it('remonte le joueur sur une pièce qui traverse son corps', () => {
    const lift = liftHeightAfterPlacing(ramp, NO_EDIT, { x: T / 2, y: 0, z: T - 1 }, height)
    expect(lift!).toBeGreaterThan(0)
    expect(lift!).toBeLessThan(height)
  })

  it('ne téléporte pas un joueur qui se trouve SOUS la rampe', () => {
    expect(liftHeightAfterPlacing(ramp, NO_EDIT, { x: T / 2, y: 0, z: 0.5 }, height)).toBeNull()
  })

  it('tient compte de l\'édition : retournée, la rampe passe au-dessus de lui', () => {
    const flipped = encodeRampRoute(ramp, { kind: 'full', dir: 2 })!
    expect(liftHeightAfterPlacing(ramp, flipped, { x: T / 2, y: 0, z: T - 1 }, height)).toBeNull()
    const half = encodeRampRoute(ramp, { kind: 'narrow', path: [2, 0] })!
    expect(liftHeightAfterPlacing(ramp, half, { x: T - 1, y: 0, z: T - 1 }, height)).toBeNull()
  })

  it('ne fait rien pour un sol au-dessus de la tête, un mur, ou hors de la pièce', () => {
    expect(liftHeightAfterPlacing(floorSpec(0, 1, 0), NO_EDIT, { x: T / 2, y: 0, z: T / 2 }, height)).toBeNull()
    expect(liftHeightAfterPlacing(wallSpec(0, 0, 0, 0), NO_EDIT, { x: T / 2, y: 0, z: 0 }, height)).toBeNull()
    expect(liftHeightAfterPlacing(ramp, NO_EDIT, { x: T * 3, y: 0, z: T / 2 }, height)).toBeNull()
  })
})

describe('pushOut', () => {
  const north = wallSpec(0, 0, 0, 0) // sur z = 0
  const push = (spec: PieceSpec, edit: number, x: number, y: number, z: number, door: DoorState = 'closed') =>
    pushOut(spec, edit, door, { x, y, z }, radius, height)

  it('écarte le joueur d\'un mur, du côté où se trouve son centre', () => {
    const inside = push(north, NO_EDIT, T / 2, 0, 0.1)
    expect(inside!.x).toBe(0)
    expect(0.1 + inside!.z).toBeCloseTo(radius + TH / 2)
    expect(push(north, NO_EDIT, T / 2, 0, -0.1)!.z).toBeLessThan(0)
  })

  it('le laisse dans l\'ouverture d\'une porte, sauf si elle se ferme sur lui', () => {
    expect(push(north, WALL_DOOR, T / 2, 0, 0, 'positive')).toBeNull()
    expect(push(north, WALL_DOOR, T / 2, 0, 0, 'closed')).not.toBeNull()
    expect(push(north, WALL_WINDOW, T / 2, 0, 0)).not.toBeNull()
  })

  it('ne touche pas un joueur éloigné, au-dessus, ou sur un sol entier', () => {
    expect(push(north, NO_EDIT, T / 2, 0, 2)).toBeNull()
    expect(push(north, NO_EDIT, T / 2, H + 0.1, 0)).toBeNull()
    expect(push(floorSpec(0, 0, 0), NO_EDIT, T / 2, 0, 0)).toBeNull()
  })

  it('l\'écarte d\'un garde-corps apparu à travers lui', () => {
    const floor = floorSpec(0, 0, 0)
    const half = maskOf(1, 3) // il reste l'ouest : garde-corps au milieu, nord-sud
    const { railThickness } = CONFIG.build
    const rail = T / 2 - railThickness / 2
    const east = push(floor, half, T / 2 + 0.1, 0.1, T / 2)!
    expect(T / 2 + 0.1 + east.x).toBeCloseTo(rail + radius + railThickness / 2)
    expect(east.z).toBeCloseTo(0)
    expect(push(floor, half, T / 2 - 0.3, 0.1, T / 2)!.x).toBeLessThan(0)
    expect(push(floor, half, 1, 0.1, T / 2)).toBeNull()
    // Debout sur le muret, ou un étage plus bas : rien ne le traverse.
    expect(push(floor, half, T / 2, CONFIG.build.railHeight + 0.2, T / 2)).toBeNull()
    expect(push(floorSpec(0, 1, 0), half, T / 2, 0, T / 2)).toBeNull()
  })
})
