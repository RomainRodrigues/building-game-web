<script setup lang="ts">
import type { Difficulty, GameMode } from '~/game/match/modes'

const MODES: readonly { id: GameMode, name: string, text: string }[] = [
  { id: 'duel', name: 'Duel 1v1', text: 'Un rival qui construit, une zone qui rétrécit. Premier à 5 manches.' },
  { id: 'boxfight', name: 'Box Fight', text: 'Chacun commence dans sa boîte, à dix mètres de l\'autre. Tout se joue à l\'édition.' },
  { id: 'freebuild', name: 'Construction libre', text: 'Matériaux et munitions illimités, cibles pour s\'échauffer.' },
]
const DIFFICULTIES: readonly { id: Difficulty, name: string }[] = [
  { id: 'easy', name: 'Facile' },
  { id: 'normal', name: 'Normal' },
  { id: 'hard', name: 'Difficile' },
]

const difficulty = useState<Difficulty>('difficulty', () => 'normal')
const showSettings = ref(false)
</script>

<template>
  <main class="menu">
    <header>
      <h1 class="title">
        Build Arena
      </h1>
      <button
        class="button"
        @click="showSettings = true"
      >
        Réglages et touches
      </button>
    </header>

    <nav>
      <NuxtLink
        v-for="mode in MODES"
        :key="mode.id"
        :to="{ path: '/play', query: { mode: mode.id, bot: difficulty } }"
        class="mode"
        :class="mode.id"
      >
        <svg
          viewBox="0 0 120 80"
          aria-hidden="true"
        >
          <g v-if="mode.id === 'duel'">
            <path d="M6 74h26V52h22V30h22v44z" />
            <path d="M84 74V18h30v56z" />
          </g>
          <g v-else-if="mode.id === 'boxfight'">
            <path d="M6 74V34l22-14 22 14v40zM22 44v14h12V44z" />
            <path d="M70 74V34l22-14 22 14v40zM86 48v26h12V48z" />
          </g>
          <g v-else>
            <path d="M10 74h100V62H10zM22 58h76V46H22zM36 42h48V30H36zM60 6l22 20H38z" />
          </g>
        </svg>
        <strong class="title">{{ mode.name }}</strong>
        <span>{{ mode.text }}</span>
      </NuxtLink>
    </nav>

    <fieldset>
      <legend>Niveau du rival</legend>
      <label
        v-for="d in DIFFICULTIES"
        :key="d.id"
      >
        <input
          v-model="difficulty"
          type="radio"
          name="difficulty"
          :value="d.id"
        >
        <span>{{ d.name }}</span>
      </label>
    </fieldset>

    <div
      v-if="showSettings"
      class="overlay"
    >
      <SettingsPanel @close="showSettings = false" />
    </div>
  </main>
</template>

<style scoped>
.menu {
  display: flex;
  flex-direction: column;
  gap: clamp(18px, 4vh, 40px);
  justify-content: center;
  min-height: 100%;
  padding: clamp(20px, 5vw, 72px);
  background: linear-gradient(160deg, #1f6fe0, #0c1a3a 75%);
}
header {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  align-items: end;
  justify-content: space-between;
}
h1 { font-size: clamp(56px, 11vw, 150px); }
nav {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: 16px;
}
.mode {
  display: grid;
  gap: 6px;
  align-content: end;
  min-height: clamp(210px, 36vh, 340px);
  padding: 20px;
  color: #fff;
  text-decoration: none;
  background: #d8424f;
  border-radius: 6px;
  transition: transform 0.12s;
}
.mode:hover { transform: translateY(-6px); }
.mode.boxfight { background: #7a45d8; }
.mode.freebuild { background: #1e9a68; }
.mode svg {
  height: clamp(80px, 15vh, 140px);
  fill: rgba(255, 255, 255, 0.92);
  fill-rule: evenodd;
}
.mode strong { font-size: 36px; }
fieldset {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0;
  padding: 0;
  border: 0;
}
legend { margin-bottom: 8px; }
fieldset input {
  position: absolute;
  opacity: 0;
}
fieldset span {
  display: block;
  padding: 9px 20px;
  background: rgba(255, 255, 255, 0.12);
  border-radius: 4px;
  cursor: pointer;
}
fieldset input:checked + span {
  color: var(--accent-ink);
  background: var(--accent);
}
fieldset input:focus-visible + span { outline: 3px solid #fff; }
.overlay {
  position: fixed;
  inset: 0;
  display: grid;
  place-items: center;
  background: rgba(8, 16, 42, 0.7);
}
@media (prefers-reduced-motion: reduce) {
  .mode { transition: none; }
}
</style>
