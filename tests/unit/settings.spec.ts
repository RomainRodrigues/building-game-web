import { describe, expect, it } from 'vitest'
import { DEFAULT_BINDINGS, isBindable, rebind } from '../../app/game/core/bindings'
import { keyLabel } from '../../app/game/settings/keyLabels'
import { DEFAULT_SETTINGS, parseSettings } from '../../app/game/settings/settings'

describe('parseSettings', () => {
  it('reprend les valeurs par défaut pour un contenu illisible', () => {
    for (const raw of [null, 'x', 42, {}, { fov: 'grand', bindings: { jump: 'Space' } }]) {
      expect(parseSettings(raw)).toEqual(DEFAULT_SETTINGS)
    }
  })

  it('garde les valeurs valides et borne les autres', () => {
    const settings = parseSettings({ sensitivity: 1.5, fov: 500, confirmEditOnRelease: false, bindings: { jump: ['KeyJ'] } })
    expect(settings).toMatchObject({ sensitivity: 1.5, fov: 105, confirmEditOnRelease: false })
    expect(settings.bindings.jump).toEqual(['KeyJ'])
    expect(settings.bindings.fire).toEqual(DEFAULT_BINDINGS.fire)
  })

  it('ne donne pas à une action ajoutée depuis une touche déjà choisie', () => {
    const [door] = DEFAULT_BINDINGS.door
    expect(parseSettings({ bindings: { jump: [door] } }).bindings.door).toEqual([])
    expect(parseSettings({ bindings: { jump: ['KeyJ'] } }).bindings.door).toEqual([door])
    // Une action volontairement laissée sans touche le reste.
    expect(parseSettings({ bindings: { door: [] } }).bindings.door).toEqual([])
  })
})

describe('rebind', () => {
  it('retire la touche de son ancienne action', () => {
    const next = rebind(DEFAULT_BINDINGS, 'jump', 'KeyG')
    expect(next.jump).toEqual(['KeyG'])
    expect(next.edit).toEqual([])
    expect(DEFAULT_BINDINGS.edit).toEqual(['KeyG'])
  })

  it('garde la touche secondaire et refuse les raccourcis du navigateur', () => {
    expect(rebind(DEFAULT_BINDINGS, 'selectWall', 'KeyE').selectWall).toEqual(['KeyE', 'Mouse4'])
    expect(isBindable('ControlLeft')).toBe(false)
    expect(rebind(DEFAULT_BINDINGS, 'jump', 'ControlLeft')).toBe(DEFAULT_BINDINGS)
  })
})

describe('keyLabel', () => {
  it('suit la disposition du clavier', () => {
    expect(keyLabel('KeyQ', new Map([['KeyQ', 'a']]))).toBe('A')
    expect(keyLabel('KeyQ', new Map())).toBe('Q')
    expect(keyLabel('Digit3', new Map([['Digit3', '"']]))).toBe('3')
    expect(keyLabel(undefined, new Map())).toBe('—')
  })
})
