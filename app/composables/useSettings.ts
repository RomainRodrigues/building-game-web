import { loadSettings, saveSettings, DEFAULT_SETTINGS, type Settings } from '~/game/settings/settings'

/** Réglages du joueur, partagés entre le menu et le jeu, et sauvegardés à chaque changement. */
export function useSettings() {
  const settings = useState<Settings>('settings', () => DEFAULT_SETTINGS)
  const loaded = useState('settings-loaded', () => false)
  onMounted(() => {
    if (loaded.value) return
    loaded.value = true
    settings.value = loadSettings()
  })

  function update(patch: Partial<Settings>) {
    settings.value = { ...settings.value, ...patch }
    saveSettings(settings.value)
  }
  return { settings, update }
}
