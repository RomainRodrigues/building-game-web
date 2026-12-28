/** Réglages du joueur, conservés dans le navigateur. */
import { ACTIONS, DEFAULT_BINDINGS, isBindable, type Bindings } from '../core/bindings'

export interface Settings {
  /** Multiplicateurs de sensibilité : général, puis en visant, construisant, éditant. */
  sensitivity: number
  aimSensitivity: number
  buildSensitivity: number
  editSensitivity: number
  fov: number
  volume: number
  /** Valider une édition dès qu'on relâche le clic. */
  confirmEditOnRelease: boolean
  quality: 'low' | 'high'
  bindings: Bindings
}

export const DEFAULT_SETTINGS: Settings = {
  sensitivity: 1,
  aimSensitivity: 0.6,
  buildSensitivity: 1,
  editSensitivity: 1,
  fov: 80,
  volume: 0.6,
  confirmEditOnRelease: false,
  quality: 'high',
  bindings: DEFAULT_BINDINGS,
}

/** Bornes des réglages numériques (partagées avec l'interface). */
export const SETTING_RANGES = {
  sensitivity: [0.1, 3],
  aimSensitivity: [0.1, 2],
  buildSensitivity: [0.1, 3],
  editSensitivity: [0.1, 3],
  fov: [60, 105],
  volume: [0, 1],
} as const satisfies Partial<Record<keyof Settings, readonly [number, number]>>

const STORAGE_KEY = 'build-arena:settings'

/** Lit des réglages de forme inconnue : toute valeur absente ou invalide reprend son défaut. */
export function parseSettings(raw: unknown): Settings {
  const settings: Settings = { ...DEFAULT_SETTINGS }
  if (typeof raw !== 'object' || raw === null) return settings
  const source = raw as Record<string, unknown>
  for (const key of Object.keys(SETTING_RANGES) as (keyof typeof SETTING_RANGES)[]) {
    const value = source[key]
    const [min, max] = SETTING_RANGES[key]
    if (typeof value === 'number' && Number.isFinite(value)) settings[key] = Math.min(max, Math.max(min, value))
  }
  if (typeof source.confirmEditOnRelease === 'boolean') settings.confirmEditOnRelease = source.confirmEditOnRelease
  if (source.quality === 'low' || source.quality === 'high') settings.quality = source.quality
  if (typeof source.bindings === 'object' && source.bindings !== null) {
    const saved = source.bindings as Record<string, unknown>
    const bindings: Bindings = { ...DEFAULT_BINDINGS }
    for (const action of ACTIONS) {
      const codes = saved[action]
      if (Array.isArray(codes) && codes.every((c): c is string => typeof c === 'string' && isBindable(c))) {
        bindings[action] = codes
      }
      // Action ajoutée depuis la sauvegarde : elle ne prend pas une touche déjà choisie.
      else if (codes === undefined) bindings[action] = DEFAULT_BINDINGS[action].filter((code) => !isTaken(saved, code))
    }
    settings.bindings = bindings
  }
  return settings
}

function isTaken(saved: Record<string, unknown>, code: string) {
  return Object.values(saved).some((codes) => Array.isArray(codes) && codes.includes(code))
}

export function loadSettings(): Settings {
  try {
    return parseSettings(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null'))
  }
  catch {
    // Stockage bloqué ou contenu illisible : on joue avec les réglages par défaut.
    return parseSettings(null)
  }
}

export function saveSettings(settings: Settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  }
  catch {
    // Stockage indisponible (navigation privée) : les réglages durent le temps de la partie.
  }
}
