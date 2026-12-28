<script setup lang="ts">
import { ACTIONS, DEFAULT_BINDINGS, isBindable, rebind, type Action } from '~/game/core/bindings'
import { DEFAULT_SETTINGS, SETTING_RANGES } from '~/game/settings/settings'

defineEmits<{ close: [] }>()
const { settings, update } = useSettings()
const label = useKeyLabels()

const SLIDERS = [
  { key: 'sensitivity', label: 'Sensibilité', step: 0.05 },
  { key: 'aimSensitivity', label: 'Sensibilité en visant', step: 0.05 },
  { key: 'buildSensitivity', label: 'Sensibilité en construisant', step: 0.05 },
  { key: 'editSensitivity', label: 'Sensibilité en éditant', step: 0.05 },
  { key: 'fov', label: 'Champ de vision', step: 1 },
  { key: 'volume', label: 'Volume', step: 0.05 },
] as const

const ACTION_LABELS: Record<Action, string> = {
  forward: 'Avancer', backward: 'Reculer', left: 'Gauche', right: 'Droite',
  jump: 'Sauter', sprint: 'Sprinter', crouch: 'S\'accroupir / glisser',
  fire: 'Tirer / construire', aim: 'Viser / changer de matériau / réinitialiser', reload: 'Recharger / tourner la rampe',
  slot1: 'Pioche', slot2: 'Fusil d\'assaut', slot3: 'Fusil à pompe', slot4: 'Mitraillette', slot5: 'Sniper', slot6: 'Bouclier',
  toggleBuild: 'Mode construction', selectWall: 'Mur', selectFloor: 'Sol', selectRamp: 'Rampe', selectRoof: 'Toit',
  edit: 'Éditer / valider', door: 'Ouvrir / fermer une porte', destroy: 'Supprimer (construction libre)',
}

/** Action dont on attend la nouvelle touche. */
const waiting = ref<Action | null>(null)
const refused = ref(false)

function capture(code: string, event: Event) {
  if (!waiting.value) return
  event.preventDefault()
  event.stopPropagation()
  if (code === 'Escape') {
    waiting.value = null
    return
  }
  refused.value = !isBindable(code)
  if (refused.value) return
  update({ bindings: rebind(settings.value.bindings, waiting.value, code) })
  waiting.value = null
}
const onKey = (e: KeyboardEvent) => capture(e.code, e)
const onMouse = (e: MouseEvent) => capture(`Mouse${e.button}`, e)
const onContextMenu = (e: Event) => e.preventDefault()

onMounted(() => {
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('mousedown', onMouse, true)
  window.addEventListener('contextmenu', onContextMenu)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey, true)
  window.removeEventListener('mousedown', onMouse, true)
  window.removeEventListener('contextmenu', onContextMenu)
})

function setNumber(key: keyof typeof SETTING_RANGES, event: Event) {
  update({ [key]: Number((event.target as HTMLInputElement).value) })
}
</script>

<template>
  <section class="settings">
    <header>
      <h2 class="title">
        Réglages
      </h2>
      <button
        class="button primary"
        @click="$emit('close')"
      >
        Fermer
      </button>
    </header>

    <div class="columns">
      <div class="column">
        <label
          v-for="s in SLIDERS"
          :key="s.key"
          class="slider"
        >
          <span>{{ s.label }}</span>
          <output>{{ settings[s.key].toFixed(s.step < 1 ? 2 : 0) }}</output>
          <input
            type="range"
            :min="SETTING_RANGES[s.key][0]"
            :max="SETTING_RANGES[s.key][1]"
            :step="s.step"
            :value="settings[s.key]"
            @input="setNumber(s.key, $event)"
          >
        </label>
        <label class="check">
          <input
            type="checkbox"
            :checked="settings.confirmEditOnRelease"
            @change="update({ confirmEditOnRelease: !settings.confirmEditOnRelease })"
          >
          Valider l'édition en relâchant le clic
        </label>
        <label class="check">
          <input
            type="checkbox"
            :checked="settings.quality === 'low'"
            @change="update({ quality: settings.quality === 'low' ? 'high' : 'low' })"
          >
          Mode performance (au prochain lancement d'une partie)
        </label>
        <button
          class="button"
          @click="update({ ...DEFAULT_SETTINGS, bindings: DEFAULT_BINDINGS })"
        >
          Tout remettre par défaut
        </button>
      </div>

      <div class="column">
        <p class="note">
          <template v-if="refused">
            Cette touche déclenche un raccourci du navigateur, choisis-en une autre.
          </template>
          <template v-else>
            Clique sur une touche pour la changer. Échap annule.
          </template>
        </p>
        <div
          v-for="action in ACTIONS"
          :key="action"
          class="binding"
        >
          <span>{{ ACTION_LABELS[action] }}</span>
          <button
            :class="{ waiting: waiting === action }"
            @click="waiting = action"
          >
            {{ waiting === action ? 'Appuie…' : label(action) }}
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.settings {
  display: flex;
  flex-direction: column;
  gap: 20px;
  width: min(900px, 94vw);
  max-height: 90vh;
  padding: 24px 28px;
  background: #13234f;
  border-radius: 6px;
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
h2 { font-size: 40px; }
.columns {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
  gap: 12px 40px;
  padding-right: 8px;
  overflow-y: auto;
}
.column {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.slider {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 2px 12px;
}
.slider input {
  grid-column: 1 / -1;
  width: 100%;
  accent-color: var(--accent);
}
output { font-variant-numeric: tabular-nums; }
.check {
  display: flex;
  gap: 10px;
  align-items: center;
}
.check input {
  width: 20px;
  height: 20px;
  accent-color: var(--accent);
}
.note {
  margin: 0;
  opacity: 0.8;
}
.binding {
  display: flex;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
}
.binding button {
  min-width: 92px;
  padding: 5px 12px;
  background: rgba(255, 255, 255, 0.12);
  border: 0;
  border-radius: 4px;
  cursor: pointer;
}
.binding button:hover { background: rgba(255, 255, 255, 0.24); }
.binding button.waiting {
  color: var(--accent-ink);
  background: var(--accent);
}
</style>
