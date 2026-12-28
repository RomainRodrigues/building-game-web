import { describe, expect, it } from 'vitest'
import { CONFIG } from '../../app/game/config'
import {
  cellOf,
  computePlacement,
  floorSpec,
  levelOf,
  rampSpec,
  roofSpec,
  wallSpec,
  yawToDir,
  type BuildAim,
  type PieceLookup,
  type PieceSpec,
  type PieceType,
  type Vec3,
} from '../../app/game/build/BuildGrid'
import { StructureGraph } from '../../app/game/build/Structure'

const T = CONFIG.build.tile
const H = CONFIG.build.height

/** Monde contenant les pièces données, interrogeable par clé comme dans le jeu. */
function world(...pieces: PieceSpec[]): PieceLookup {
  const byKey = new Map(pieces.map((piece) => [piece.key, piece]))
  return (key) => byKey.get(key)
}
const empty = world()

/** Joueur au centre de la case (0, 0), au sol, regardant droit vers -Z sans obstacle. */
function aim(overrides: Partial<BuildAim> = {}): BuildAim {
  return { feet: { x: T / 2, y: 0, z: T / 2 }, yaw: 0, pitch: 0, clearance: Infinity, ...overrides }
}
const keysOf = (specs: readonly PieceSpec[]) => specs.map(({ key }) => key)
const at = (z: number, y = 0): Vec3 => ({ x: T / 2, y, z })
const place = (type: PieceType, overrides: Partial<BuildAim> = {}, lookup = empty) => computePlacement(type, aim(overrides), lookup)

describe('yawToDir', () => {
  it.each([
    [0, 0],
    [Math.PI / 2, 1],
    [Math.PI, 2],
    [-Math.PI / 2, 3],
    [2 * Math.PI, 0],
    [-2.5 * Math.PI, 3],
  ])('yaw %f -> direction %i', (yaw, dir) => {
    expect(yawToDir(yaw)).toBe(dir)
  })

  it('arrondit au quart de tour le plus proche', () => {
    expect(yawToDir(0.7)).toBe(0)
    expect(yawToDir(0.9)).toBe(1)
  })
})

describe('cellOf / levelOf', () => {
  it('gère les coordonnées négatives', () => {
    expect(cellOf(0.1, -0.1)).toEqual([0, -1])
    expect(cellOf(-T - 0.1, T)).toEqual([-2, 1])
  })

  it('compte un joueur posé sur un sol à l\'étage de ce sol', () => {
    expect(levelOf(0)).toBe(0)
    expect(levelOf(H - 0.1)).toBe(1)
    expect(levelOf(H + 0.1)).toBe(1)
  })
})

describe('wallSpec', () => {
  it('donne la même clé aux deux côtés d\'une arête partagée', () => {
    expect(wallSpec(0, 0, 0, 3).key).toBe(wallSpec(1, 0, 0, 1).key)
    expect(wallSpec(0, 0, 0, 2).key).toBe(wallSpec(0, 0, 1, 0).key)
  })

  it('place le mur sur la frontière de la case', () => {
    const north = wallSpec(0, 0, 0, 0)
    expect(north.z).toBe(0)
    expect(north.y).toBe(H / 2)
    const east = wallSpec(0, 1, 0, 3)
    expect(east.x).toBe(T)
    expect(east.y).toBe(H + H / 2)
  })
})

describe('roofSpec', () => {
  it('occupe le même emplacement qu\'une rampe (volume de la case)', () => {
    for (const dir of [0, 1, 2, 3] as const) {
      expect(roofSpec(0, 1, 0).key).toBe(rampSpec(0, 1, 0, dir).key)
    }
    expect(roofSpec(0, 1, 0).key).not.toBe(rampSpec(0, 0, 0, 0).key)
  })

  it('pose la base au sommet de l\'étage et a une clé distincte du sol', () => {
    const roof = roofSpec(0, 1, 0)
    expect(roof.y - roof.sy / 2).toBeCloseTo(H)
    expect(roof.key).not.toBe(floorSpec(0, 1, 0).key)
  })
})

describe('computePlacement', () => {
  describe('mur', () => {
    it.each([0.2, 1, 2.5, 4.8])('se pose sur le bord avant de sa case, à %f m de ce bord', (z) => {
      expect(place('wall', { feet: at(z) }).spec.key).toBe(wallSpec(0, 0, 0, 0).key)
    })

    it('enferme le joueur en tournant sur soi-même, où qu\'il soit dans la case', () => {
      const feet = { x: 0.7, y: 0, z: 4.2 }
      const keys = [0, 1, 2, 3].map((turn) => place('wall', { feet, yaw: (turn * Math.PI) / 2 }).spec.key)
      expect(keys).toEqual(([0, 1, 2, 3] as const).map((dir) => wallSpec(0, 0, 0, dir).key))
    })

    it('passe à l\'étage du dessus quand le regard dépasse le haut du mur', () => {
      expect(place('wall', { pitch: 0.4 }).spec.level).toBe(0)
      expect(place('wall', { pitch: 0.9 }).spec.level).toBe(1)
      expect(place('wall', { pitch: 1.5 }).spec.level).toBe(1)
    })

    it('se pose sous le bout de la rampe qu\'on monte, au-dessus en levant les yeux', () => {
      const feet = at(2.5, 2.2)
      expect(place('wall', { feet, clearance: 2.2 }).spec.key).toBe(wallSpec(0, 0, 0, 0).key)
      expect(place('wall', { feet, pitch: 0.3 }).spec.key).toBe(wallSpec(0, 1, 0, 0).key)
    })
  })

  it('dans une suite de rampes, un mur se pose devant soi, jamais au bout de la suivante', () => {
    const ramps = [rampSpec(0, 0, 0, 0), rampSpec(0, 1, -1, 0)]
    const front = wallSpec(0, 1, 0, 0)
    // Où qu'on soit sur sa rampe, en regardant vers le haut.
    for (const [z, y] of [[0.5, 3.8], [2.5, 2.1], [4, 0.9]] as const) {
      const looking = { feet: at(z, y), pitch: 0.45 }
      expect(place('wall', looking, world(...ramps)).spec.key).toBe(front.key)
      expect(place('wall', looking, world(...ramps, front)).spec.key).toBe(front.key)
    }
  })

  it('un mur sans appui se rabat sur l\'étage du dessous, qui le portera', () => {
    const { fallbacks } = place('wall', { feet: at(1, 4.2), yaw: Math.PI / 2 })
    expect(keysOf(fallbacks)).toEqual([wallSpec(0, 0, 0, 1).key])
  })

  describe('sol', () => {
    it('se pose devant, ou à ses pieds si on regarde en bas ou depuis le fond de sa case', () => {
      expect(place('floor').spec.key).toBe(floorSpec(0, 0, -1).key)
      expect(place('floor', { pitch: -1, clearance: 2.1 }).spec.key).toBe(floorSpec(0, 0, 0).key)
      expect(place('floor', { feet: at(4.5) }).spec.key).toBe(floorSpec(0, 0, 0).key)
    })

    it('se rabat sur sa propre case si la suivante est dans le vide', () => {
      expect(place('floor', { feet: at(1, H + 0.1) })).toMatchObject({
        spec: { key: floorSpec(0, 1, -1).key }, fallbacks: [{ key: floorSpec(0, 1, 0).key }],
      })
    })

    it('ne part pas vers la case suivante sans avancer sur le sol posé', () => {
      const floor = floorSpec(0, 0, 0)
      expect(place('floor', { feet: at(4.5) }, world(floor)).spec.key).toBe(floor.key)
      expect(place('floor', { feet: at(3) }, world(floor)).spec.key).toBe(floorSpec(0, 0, -1).key)
      expect(place('floor', { feet: at(3) }, world(floor, wallSpec(0, 0, 0, 0)))).toMatchObject({ spec: { key: floor.key } })
    })

    it('se pose au-dessus de la tête en levant les yeux, ou sur la moitié haute d\'une rampe', () => {
      expect(place('floor', { pitch: 1.3 }).spec.key).toBe(floorSpec(0, 1, 0).key)
      expect(place('floor', { feet: at(4, 1) }).spec.level).toBe(0)
      expect(place('floor', { feet: at(1, 3.2) }).spec.level).toBe(1)
    })

    it('descend d\'un étage en regardant dans le vide', () => {
      expect(place('floor', { feet: at(1, H + 0.1), pitch: -1.2 }).spec.level).toBe(0)
      expect(place('floor', { feet: at(1, H + 0.1), pitch: -1.2, clearance: 1.9 }).spec.level).toBe(1)
    })
  })

  describe('toit', () => {
    it('couvre sa boîte dès qu\'on lève un peu les yeux', () => {
      const boxed = { pitch: 0.3, clearance: 2.4 }
      expect(place('roof', boxed).spec.key).toBe(roofSpec(0, 1, 0).key)
      expect(place('roof', { ...boxed, pitch: 0 }).spec.key).toBe(roofSpec(0, 0, 0).key)
    })

    it('se pose au-dessus d\'une rampe, relié à elle', () => {
      const ramp = rampSpec(0, 0, 0, 0)
      const roof = place('roof', { feet: at(4, 1), clearance: 2 }, world(ramp)).spec
      expect(roof.key).toBe(roofSpec(0, 1, 0).key)
      const graph = new StructureGraph()
      graph.add(ramp)
      expect(graph.isSupported(roof)).toBe(true)
    })
  })

  describe('rampe', () => {
    it('monte dans le sens du regard, devant soi', () => {
      expect(place('ramp').spec).toMatchObject({ key: rampSpec(0, 0, -1, 0).key, dir: 0 })
      expect(place('ramp', { yaw: -Math.PI / 2 }).spec).toMatchObject({ key: rampSpec(1, 0, 0, 3).key, dir: 3 })
    })

    it('se pose dans sa case devant un mur, ou depuis le fond de la case', () => {
      expect(place('ramp', { feet: at(2), clearance: 1.9 }).spec.key).toBe(rampSpec(0, 0, 0, 0).key)
      expect(place('ramp', { feet: at(4) }).spec.key).toBe(rampSpec(0, 0, 0, 0).key)
    })

    it('tourne par quarts de tour sans changer de case', () => {
      expect(place('ramp', { rotation: 1 }).spec).toMatchObject({ key: rampSpec(0, 0, -1, 0).key, dir: 1 })
    })

    describe('prolonge la rampe qu\'on monte', () => {
      const current = rampSpec(0, 0, 0, 0)
      const next = rampSpec(0, 1, -1, 0)
      /** Rampe proposée à `z` mètres du haut, en regardant à `pitch` radians. */
      const from = (z: number, pitch: number) =>
        place('ramp', { feet: at(z, (T - z) * (H / T) + 0.1), pitch, clearance: 2.2 }, world(current)).spec.key

      it('quand le regard passe par-dessus son sommet', () => {
        for (const z of [2, 0.8, 0.1]) expect(from(z, 0)).toBe(next.key)
        const graph = new StructureGraph()
        graph.add(current)
        expect(graph.isSupported(next)).toBe(true)
      })

      it('plus tôt en levant les yeux, plus tard en les baissant', () => {
        expect(from(3, 0)).toBe(current.key)
        expect(from(3, 0.3)).toBe(next.key)
        expect(from(2, -0.4)).toBe(current.key)
        expect(from(0.5, -0.4)).toBe(next.key)
      })

      it('jamais depuis le bas, même en levant les yeux', () => {
        for (const pitch of [-0.3, 0, 0.3, 0.6, 1]) expect(from(4.5, pitch)).toBe(current.key)
      })
    })

    it('tourne à l\'étage suivant dans la même case en sautant en haut d\'une rampe ("90")', () => {
      const current = rampSpec(0, 0, 0, 0)
      const spec = place('ramp', { feet: { x: 3.5, y: 4.2, z: 1 }, yaw: Math.PI / 2 }, world(current)).spec
      expect(spec).toMatchObject({ key: rampSpec(0, 1, 0, 1).key, dir: 1 })
      // Tout près du bord, on part au contraire vers la case suivante.
      const leaving = place('ramp', { feet: { x: 1, y: 4.2, z: 1 }, yaw: Math.PI / 2 }, world(current)).spec
      expect(leaving.key).toBe(rampSpec(-1, 1, 0, 1).key)
    })
  })

  describe('portée', () => {
    it('vise la case de devant depuis presque toute la case', () => {
      const { aimReach } = CONFIG.build
      for (const type of ['floor', 'ramp', 'roof'] as const) {
        expect(place(type, { feet: at(aimReach - 0.1) }).spec.z).toBe(-T / 2)
        expect(place(type, { feet: at(aimReach + 0.1) }).spec.z).toBe(T / 2)
      }
    })

    it('ne dépend pas de l\'angle : même portée en regardant de biais', () => {
      expect(place('floor', { feet: at(3.8), yaw: 0.4 }).spec.key).toBe(floorSpec(0, 0, -1).key)
    })
  })

  describe('diagonale', () => {
    const turn = Math.PI / 2
    const corners = [
      [0.5, -1, -1], [1.5, -1, 1], [2.5, 1, 1], [3.5, 1, -1],
    ] as const

    it.each(corners)('atteint les 4 cases en coin (%f quart de tour)', (quarters, cx, cz) => {
      // Un peu avant et un peu après 45° : la case ne change pas.
      for (const nudge of [-0.2, -0.01, 0.01, 0.2]) {
        const yaw = quarters * turn + nudge
        expect(place('floor', { yaw }).spec.key).toBe(floorSpec(cx, 0, cz).key)
        expect(place('ramp', { yaw }).spec.key).toBe(rampSpec(cx, 0, cz, 0).key)
        expect(place('roof', { yaw }).spec.key).toBe(roofSpec(cx, 0, cz).key)
      }
    })

    it('est accessible de partout à portée, plus facilement près du côté visé', () => {
      const cellAt = (x: number, yaw: number) => place('floor', { feet: { x, y: 0, z: 2 }, yaw }).spec.key
      const [front, corner] = [floorSpec(0, 0, -1).key, floorSpec(-1, 0, -1).key]
      for (const x of [0.3, 2.5, 4.7]) {
        expect(cellAt(x, 0.75)).toBe(corner)
        // Un léger écart ne fait jamais quitter l'axe.
        expect(cellAt(x, 0.2)).toBe(front)
      }
      expect(cellAt(0.3, 0.4)).toBe(corner)
      expect(cellAt(4.7, 0.6)).toBe(front)
    })

    it('garde le sens de montée du côté regardé', () => {
      expect(place('ramp', { yaw: 0.7 }).spec).toMatchObject({ key: rampSpec(-1, 0, -1, 0).key, dir: 0 })
      expect(place('ramp', { yaw: 0.9 }).spec).toMatchObject({ key: rampSpec(-1, 0, -1, 1).key, dir: 1 })
    })

    it('se rabat dans le vide sur la case traversée, puis sur la sienne', () => {
      const up = H + 0.1
      const ahead = place('floor', { feet: { x: 2.5, y: up, z: 1 }, yaw: 0.7 })
      expect(keysOf([ahead.spec, ...ahead.fallbacks])).toEqual([floorSpec(-1, 1, -1), floorSpec(0, 1, -1), floorSpec(0, 1, 0)].map(({ key }) => key))
      const along = place('floor', { feet: { x: 0.5, y: up, z: 3 }, yaw: 0.7 })
      expect(keysOf([along.spec, ...along.fallbacks])).toEqual([floorSpec(-1, 1, -1), floorSpec(-1, 1, 0), floorSpec(0, 1, 0)].map(({ key }) => key))
    })

    it('ne passe pas à travers un mur', () => {
      const [north, west] = [wallSpec(0, 0, 0, 0), wallSpec(0, 0, 0, 1)]
      const corner = { feet: { x: 2.5, y: 0, z: 2 }, yaw: 0.7 }
      // Mur devant : le regard s'y arrête.
      expect(place('floor', { ...corner, clearance: 2.4 }, world(north)).spec.key).toBe(floorSpec(0, 0, 0).key)
      // Mur entre la case de devant et celle en coin : on construit devant.
      expect(place('floor', corner, world(wallSpec(0, 0, -1, 1))).spec.key).toBe(floorSpec(0, 0, -1).key)
      // En longeant un mur latéral, devant reste accessible.
      const hugging = { feet: { x: 0.4, y: 0, z: 2 }, yaw: 0.4, clearance: 0.8 }
      expect(place('floor', hugging, world(west)).spec.key).toBe(floorSpec(-1, 0, -1).key)
      expect(place('floor', hugging, world(west, wallSpec(0, 0, -1, 1))).spec.key).toBe(floorSpec(0, 0, -1).key)
    })

    it('élargit une montée de rampes', () => {
      const current = rampSpec(0, 0, 0, 0)
      const feet = at(1, 3.3)
      const { spec, fallbacks } = place('ramp', { feet, yaw: 0.6 }, world(current))
      expect(keysOf([spec, ...fallbacks])).toEqual([rampSpec(-1, 1, -1, 0).key, rampSpec(0, 1, -1, 0).key])
      const graph = new StructureGraph()
      graph.add(current)
      expect(graph.isSupported(spec)).toBe(false)
      graph.add(fallbacks[0]!)
      expect(graph.isSupported(spec)).toBe(true)
    })

    it('élargit un mur déjà posé, d\'un clic seulement', () => {
      const front = wallSpec(0, 0, 0, 0)
      expect(place('wall', { yaw: 0.7 })).toMatchObject({ spec: { key: front.key }, singleClick: false })
      expect(place('wall', { yaw: 0.7 }, world(front))).toMatchObject({ spec: { key: wallSpec(-1, 0, 0, 0).key }, singleClick: true })
      expect(place('wall', { yaw: -0.7 }, world(front)).spec.key).toBe(wallSpec(1, 0, 0, 0).key)
      // Dans une boîte, un mur de côté l'empêche.
      expect(place('wall', { yaw: 0.7 }, world(front, wallSpec(0, 0, 0, 1))).spec.key).toBe(front.key)
    })
  })
})
