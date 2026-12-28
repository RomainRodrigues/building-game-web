import { describe, expect, it } from 'vitest'
import { CONFIG } from '../../app/game/config'
import { growthOver, MATERIAL_TYPES, MATERIALS, maxHpOf, nextMaterial, ResourceBag } from '../../app/game/build/materials'

describe('points de vie', () => {
  it('atteignent leur maximum au bout de la durée de construction', () => {
    for (const material of MATERIAL_TYPES) {
      const { initialHp, buildTime } = MATERIALS[material]
      expect(initialHp + growthOver(material, 'wall', buildTime)).toBeCloseTo(maxHpOf(material, 'wall'))
      expect(maxHpOf(material, 'floor')).toBeLessThan(maxHpOf(material, 'wall'))
    }
  })
})

describe('ResourceBag', () => {
  it('fait payer chaque pièce et refuse un achat impossible', () => {
    const bag = new ResourceBag()
    bag.add('wood', CONFIG.build.cost)
    expect(bag.spend('wood')).toBe(true)
    expect(bag.spend('wood')).toBe(false)
    expect(bag.amounts.wood).toBe(0)
  })

  it('plafonne la réserve', () => {
    const bag = new ResourceBag()
    bag.add('metal', CONFIG.build.maxResource * 2)
    expect(bag.amounts.metal).toBe(CONFIG.build.maxResource)
  })

  it('passe au matériau suivant quand le préféré est épuisé', () => {
    const bag = new ResourceBag()
    expect(bag.firstAffordable('wood')).toBeNull()
    bag.add('metal', 50)
    expect(bag.firstAffordable('wood')).toBe('metal')
    expect(nextMaterial('metal')).toBe('wood')
  })

  it('ne dépense rien en illimité', () => {
    const bag = new ResourceBag(true)
    expect(bag.spend('stone')).toBe(true)
    expect(bag.amounts.stone).toBe(0)
  })
})
