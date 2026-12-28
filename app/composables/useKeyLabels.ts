import type { Action } from '~/game/core/bindings'
import { detectLayout, keyLabel, type LayoutMap } from '~/game/settings/keyLabels'

/** Nom affiché de la touche principale d'une action, selon le clavier du joueur. */
export function useKeyLabels() {
  const { settings } = useSettings()
  const layout = shallowRef<LayoutMap>(new Map())
  onMounted(async () => {
    layout.value = await detectLayout()
  })
  return (action: Action) => keyLabel(settings.value.bindings[action][0], layout.value)
}
