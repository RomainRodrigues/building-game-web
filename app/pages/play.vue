<script setup lang="ts">
import { isDifficulty, isGameMode } from '~/game/match/modes'

const route = useRoute()
const mode = isGameMode(route.query.mode) ? route.query.mode : 'duel'
const difficulty = isDifficulty(route.query.bot) ? route.query.bot : 'normal'

const canvas = useTemplateRef('canvas')
const hudView = useTemplateRef('hudView')
/** Change à chaque nouvel essai : le composant est alors recréé de zéro. */
const attempt = ref(0)
</script>

<template>
  <GameCanvas
    :key="attempt"
    ref="canvas"
    class="screen"
    :mode="mode"
    :difficulty="difficulty"
    @event="hudView?.push($event)"
  >
    <template #default="{ hud, error }">
      <div
        v-if="error"
        class="overlay"
      >
        <GameError
          :error="error"
          @retry="attempt++"
        />
      </div>
      <div
        v-else-if="!hud"
        class="overlay"
      >
        Chargement…
      </div>
      <GameHud
        v-else
        ref="hudView"
        :hud="hud"
        @resume="canvas?.lock()"
        @restart="canvas?.restart()"
      />
    </template>
  </GameCanvas>
</template>

<style scoped>
.screen {
  width: 100vw;
  height: 100vh;
}

.overlay {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font-size: 24px;
  background: var(--bg);
}
</style>
