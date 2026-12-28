<script setup lang="ts">
import type { Game, HudEvent, HudState } from '~/game/Game'
import type { Difficulty, GameMode } from '~/game/match/modes'

/**
 * Pont entre Vue et le moteur.
 *
 * - Le moteur n'est JAMAIS rendu réactif : il vit dans une variable simple.
 *   Le mettre dans un `ref()` envelopperait la scène 3D dans des proxies Vue
 *   et effondrerait les performances.
 * - Seul `hud` est réactif ; le moteur le met à jour une dizaine de fois par seconde.
 */
const props = defineProps<{ mode: GameMode, difficulty: Difficulty }>()
const emit = defineEmits<{ event: [event: HudEvent] }>()

const { settings } = useSettings()
const container = useTemplateRef<HTMLDivElement>('container')
const hud = shallowRef<HudState | null>(null)
const error = shallowRef<Error | null>(null)

let game: Game | undefined
let unmounted = false

onMounted(async () => {
  try {
    // Import dynamique : Three.js et Rapier ne sont chargés que sur la page de jeu.
    const [{ Game }, { exposeForDebug }] = await Promise.all([import('~/game/Game'), import('~/game/debug')])
    const instance = await Game.create(container.value!, {
      mode: props.mode,
      difficulty: props.difficulty,
      settings: toRaw(settings.value),
    })
    if (unmounted) {
      instance.dispose()
      return
    }
    game = instance
    game.onHud = (state) => (hud.value = state)
    game.onHudEvent = (event) => emit('event', event)
    game.start()
    exposeForDebug(game)
  }
  catch (e) {
    console.error(e)
    error.value = e instanceof Error ? e : new Error(String(e))
  }
})

watch(settings, (value) => game?.applySettings(toRaw(value)))

onBeforeUnmount(() => {
  unmounted = true
  game?.dispose()
  game = undefined
  import('~/game/debug').then(({ exposeForDebug }) => exposeForDebug(undefined))
})

defineExpose({
  lock: () => game?.lock(),
  restart: () => game?.restart(),
})
</script>

<template>
  <div class="game">
    <div
      ref="container"
      class="viewport"
    />
    <slot
      :hud="hud"
      :error="error"
    />
  </div>
</template>

<style scoped>
.game {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
}

.viewport {
  position: absolute;
  inset: 0;
}

.viewport :deep(canvas) {
  display: block;
  width: 100%;
  height: 100%;
}
</style>
