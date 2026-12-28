import { describe, expect, it } from 'vitest'
import { Arsenal, type TriggerInput } from '../../app/game/combat/Arsenal'
import { ITEMS, pelletDamage, spreadOf, type ItemId, type Stance } from '../../app/game/combat/items'
import { Vitals } from '../../app/game/combat/Vitals'

const DT = 1 / 60
const RELEASED: TriggerInput = { held: false, pressed: false, reload: false }
const HELD: TriggerInput = { held: true, pressed: false, reload: false }
const PRESSED: TriggerInput = { held: true, pressed: true, reload: false }
const RELOAD: TriggerInput = { held: false, pressed: false, reload: true }

/** Avance pendant `seconds` et compte les événements. */
function run(arsenal: Arsenal, seconds: number, trigger: TriggerInput, shieldFull = false) {
  const events: Record<string, number> = {}
  for (let t = 0; t < Math.round(seconds / DT); t++) {
    const event = arsenal.update(DT, trigger, shieldFull)
    if (event) events[event] = (events[event] ?? 0) + 1
  }
  return events
}
function armed(id: ItemId) {
  const arsenal = new Arsenal()
  arsenal.selectItem(id)
  run(arsenal, 1, RELEASED)
  return arsenal
}

describe('Vitals', () => {
  it('entame le bouclier avant la vie', () => {
    const vitals = new Vitals()
    expect(vitals.damage(60)).toMatchObject({ dealt: 60, shieldHit: true, shieldBroken: false })
    expect(vitals.damage(60)).toMatchObject({ dealt: 60, shieldBroken: true, killed: false })
    expect(vitals.shield).toBe(0)
    expect(vitals.health).toBe(80)
  })

  it('ne compte que les dégâts encaissés et signale la mort une seule fois', () => {
    const vitals = new Vitals()
    expect(vitals.damage(500)).toMatchObject({ dealt: 200, killed: true })
    expect(vitals.damage(10)).toMatchObject({ dealt: 0, killed: false })
  })

  it('laisse les chutes et la tempête traverser le bouclier', () => {
    const vitals = new Vitals()
    vitals.damage(30, true)
    expect(vitals.shield).toBe(100)
    expect(vitals.health).toBe(70)
  })
})

describe('dégâts et dispersion', () => {
  it('diminuent avec la distance jusqu\'à un minimum', () => {
    const { shotgun } = ITEMS
    expect(pelletDamage(shotgun, 2, false)).toBe(shotgun.damage)
    expect(pelletDamage(shotgun, 13, false)).toBeLessThan(shotgun.damage)
    expect(pelletDamage(shotgun, 100, false)).toBeCloseTo(shotgun.damage * shotgun.minFactor)
    expect(pelletDamage(shotgun, 2, true)).toBeCloseTo(shotgun.damage * shotgun.headMultiplier)
  })

  it('dépend de la posture', () => {
    const still: Stance = { aiming: false, airborne: false, moving: false, crouched: false }
    const { rifle, sniper, shotgun } = ITEMS
    const base = spreadOf(rifle, 0, still)
    expect(spreadOf(rifle, 0, { ...still, aiming: true })).toBeLessThan(base)
    expect(spreadOf(rifle, 0, { ...still, airborne: true })).toBeGreaterThan(base)
    expect(spreadOf(rifle, 0.01, still)).toBeGreaterThan(base)
    expect(spreadOf(sniper, 0, { ...still, aiming: true })).toBe(0)
    expect(spreadOf(shotgun, 0, { ...still, airborne: true })).toBe(shotgun.spread)
  })
})

describe('Arsenal', () => {
  it('respecte la cadence d\'une arme automatique', () => {
    const shots = run(armed('rifle'), 1, HELD).shot!
    expect(shots).toBeGreaterThanOrEqual(5)
    expect(shots).toBeLessThanOrEqual(6)
  })

  it('exige un appui par tir pour une arme semi-automatique', () => {
    const arsenal = armed('shotgun')
    expect(run(arsenal, 2, HELD).shot).toBeUndefined()
    expect(arsenal.update(DT, PRESSED, false)).toBe('shot')
    expect(run(arsenal, 2, HELD).shot).toBeUndefined()
  })

  it('recharge tout seul une arme vide, en puisant dans la réserve', () => {
    const arsenal = armed('sniper')
    const { reserve } = arsenal.slot
    expect(arsenal.update(DT, PRESSED, false)).toBe('shot')
    run(arsenal, ITEMS.sniper.fireDelay, RELEASED)
    expect(arsenal.update(DT, PRESSED, false)).toBe('reload')
    run(arsenal, ITEMS.sniper.reloadTime + DT, RELEASED)
    expect(arsenal.slot).toMatchObject({ ammo: 1, reserve: reserve - 1 })
  })

  it('peut tirer pendant un rechargement cartouche par cartouche', () => {
    const arsenal = armed('shotgun')
    for (let i = 0; i < 3; i++) {
      arsenal.update(DT, PRESSED, false)
      run(arsenal, 1, RELEASED)
    }
    expect(arsenal.slot.ammo).toBe(2)
    arsenal.update(DT, RELOAD, false)
    run(arsenal, ITEMS.shotgun.reloadTime + 0.1, RELEASED)
    expect(arsenal.slot.ammo).toBe(3)
    expect(arsenal.reloading).toBe(true)
    expect(arsenal.update(DT, PRESSED, false)).toBe('shot')
    expect(arsenal.reloading).toBe(false)
  })

  it('annule le rechargement en changeant d\'arme', () => {
    const arsenal = armed('rifle')
    arsenal.update(DT, PRESSED, false)
    run(arsenal, 0.3, RELEASED)
    arsenal.update(DT, RELOAD, false)
    expect(arsenal.reloading).toBe(true)
    arsenal.cycle(1)
    expect(arsenal.reloading).toBe(false)
  })

  it('consomme une potion au bout du temps d\'utilisation, jamais bouclier plein', () => {
    const arsenal = armed('shield')
    expect(run(arsenal, 3, HELD, true).consumed).toBeUndefined()
    expect(run(arsenal, ITEMS.shield.useTime + 0.1, HELD).consumed).toBe(1)
    expect(arsenal.slot.ammo).toBe(ITEMS.shield.count - 1)
  })
})
