/**
 * Association actions -> touches PHYSIQUES (`KeyboardEvent.code`).
 * "KeyW" est la touche Z en AZERTY et W en QWERTY : les contrôles
 * fonctionnent sur tous les claviers sans configuration.
 *
 * Le joueur peut les modifier (voir `settings/settings.ts`) : la première touche
 * de chaque liste est celle qu'affichent le HUD et les réglages.
 */
export const DEFAULT_BINDINGS = {
  forward: ['KeyW', 'ArrowUp'],
  backward: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  jump: ['Space'],
  sprint: ['ShiftLeft'],
  crouch: ['KeyF'],
  fire: ['Mouse0'],
  aim: ['Mouse2'],
  reload: ['KeyR'],
  slot1: ['Digit1'],
  slot2: ['Digit2'],
  slot3: ['Digit3'],
  slot4: ['Digit4'],
  slot5: ['Digit5'],
  slot6: ['Digit6'],
  toggleBuild: ['KeyQ'],
  selectWall: ['KeyZ', 'Mouse4'],
  selectFloor: ['KeyX'],
  selectRamp: ['KeyC', 'Mouse3'],
  selectRoof: ['KeyV'],
  edit: ['KeyG'],
  door: ['KeyE'],
  destroy: ['KeyT'],
} as const satisfies Record<string, readonly string[]>

export type Action = keyof typeof DEFAULT_BINDINGS
export type Bindings = Record<Action, readonly string[]>

export const ACTIONS = Object.keys(DEFAULT_BINDINGS) as Action[]

/**
 * Touches interdites : Ctrl et Meta déclenchent des raccourcis que le navigateur
 * ne laisse pas bloquer (Ctrl+W ferme l'onglet), Échap libère la souris.
 */
const RESERVED = /^(Control|Meta|Escape|F5|F11|F12)/

export function isBindable(code: string) {
  return !RESERVED.test(code)
}

/** Associe `code` à `action`, en le retirant de toute autre action. */
export function rebind(bindings: Bindings, action: Action, code: string): Bindings {
  if (!isBindable(code)) return bindings
  const next = { ...bindings }
  for (const other of ACTIONS) {
    if (next[other].includes(code)) next[other] = next[other].filter((c) => c !== code)
  }
  next[action] = [code, ...next[action].slice(1)]
  return next
}
