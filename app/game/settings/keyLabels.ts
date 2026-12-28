/** Noms lisibles des touches physiques, selon la disposition du clavier. */

const NAMED: Record<string, string> = {
  Space: 'Espace', ShiftLeft: 'Maj', ShiftRight: 'Maj D', AltLeft: 'Alt', AltRight: 'AltGr', Tab: 'Tab',
  CapsLock: 'Verr', Enter: 'Entrée', Backspace: 'Retour',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
  Mouse0: 'Clic G', Mouse1: 'Clic M', Mouse2: 'Clic D', Mouse3: 'Souris 4', Mouse4: 'Souris 5',
}

const AZERTY: Record<string, string> = { KeyQ: 'A', KeyA: 'Q', KeyW: 'Z', KeyZ: 'W', Semicolon: 'M', KeyM: ',' }

export type LayoutMap = ReadonlyMap<string, string>

/** Disposition réelle si le navigateur la donne, sinon AZERTY pour un navigateur en français. */
export async function detectLayout(): Promise<LayoutMap> {
  const keyboard = (navigator as Navigator & { keyboard?: { getLayoutMap(): Promise<LayoutMap> } }).keyboard
  try {
    if (keyboard) return await keyboard.getLayoutMap()
  }
  catch {
    // Refusé dans une iframe : on se rabat sur la langue.
  }
  return new Map(navigator.language.startsWith('fr') ? Object.entries(AZERTY) : [])
}

export function keyLabel(code: string | undefined, layout: LayoutMap): string {
  if (!code) return '—'
  if (NAMED[code]) return NAMED[code]
  if (code.startsWith('Digit')) return code.slice(5)
  const mapped = layout.get(code)
  if (mapped) return mapped.toUpperCase()
  return code.replace(/^Key/, '').replace(/^Numpad/, 'Num ')
}
