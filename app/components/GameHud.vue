<script setup lang="ts">
import { PIECE_TYPES, type PieceType } from '~/game/build/BuildGrid'
import { MATERIAL_TYPES } from '~/game/build/materials'
import { CONFIG } from '~/game/config'
import { itemDef } from '~/game/combat/items'
import type { Action } from '~/game/core/bindings'
import type { HudEvent, HudState } from '~/game/Game'
import { MODES } from '~/game/match/modes'

const props = defineProps<{ hud: HudState }>()
defineEmits<{ resume: [], restart: [] }>()

const label = useKeyLabels()
const showSettings = ref(false)

const PIECE_ACTIONS: Record<PieceType, Action> = { wall: 'selectWall', floor: 'selectFloor', ramp: 'selectRamp', roof: 'selectRoof' }
const SLOT_ACTIONS: readonly Action[] = ['slot1', 'slot2', 'slot3', 'slot4', 'slot5', 'slot6']

const match = computed(() => props.hud.match)
const finished = computed(() => match.value?.phase === 'matchEnd')
const paused = computed(() => !props.hud.locked)
const building = computed(() => props.hud.piece !== null)
const activeGun = computed(() => {
  const slot = props.hud.slots[props.hud.activeSlot]!
  return !building.value && itemDef(slot.id).kind === 'gun' ? slot : null
})

const banner = computed(() => {
  const m = match.value
  if (!m) return null
  if (m.phase === 'countdown') return { title: String(m.countdown), text: `Manche ${m.round}` }
  if (m.phase === 'roundEnd') return { title: m.roundWinner === 'player' ? 'Manche gagnée' : 'Manche perdue', text: `${m.score.player} – ${m.score.opponent}` }
  if (m.phase === 'matchEnd') return { title: m.roundWinner === 'player' ? 'Victoire !' : 'Défaite', text: `${m.score.player} – ${m.score.opponent} · Échap pour rejouer` }
  return null
})
const stormTime = computed(() => {
  const seconds = match.value?.stormTimer ?? 0
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
})

// ---------------------------------------------------------------- événements

/** Durées d'affichage (ms), alignées sur les animations CSS. */
const LIFETIMES: Record<HudEvent['type'], number> = { hit: 900, hurt: 700, kill: 5000, harvest: 1100 }

/** Voiles de dégâts superposés au maximum : au-delà, une rafale masquerait l'écran. */
const MAX_HURT_VEILS = 2

interface Shown {
  readonly id: number
  readonly event: HudEvent
}
const shown = shallowRef<readonly Shown[]>([])
const timers = new Set<ReturnType<typeof setTimeout>>()
let nextId = 0

function push(event: HudEvent) {
  const id = nextId++
  shown.value = [...shown.value, { id, event }]
  const timer = setTimeout(() => {
    timers.delete(timer)
    shown.value = shown.value.filter((s) => s.id !== id)
  }, LIFETIMES[event.type])
  timers.add(timer)
}
onBeforeUnmount(() => timers.forEach(clearTimeout))
defineExpose({ push })

function ofType<T extends HudEvent['type']>(type: T) {
  return shown.value.flatMap(({ id, event }) => (event.type === type ? [{ id, ...(event as Extract<HudEvent, { type: T }>) }] : []))
}
const hits = computed(() => ofType('hit'))
const lastHit = computed(() => hits.value.at(-1))
const hurts = computed(() => ofType('hurt').slice(-MAX_HURT_VEILS))
const kills = computed(() => ofType('kill'))
const harvests = computed(() => ofType('harvest'))
</script>

<template>
  <div class="hud">
    <div
      v-if="match?.outsideStorm"
      class="storm-veil"
    />
    <div
      v-if="hud.scoped"
      class="scope"
    />

    <!-- Réticule -->
    <template v-if="!paused && !hud.scoped">
      <div
        class="crosshair"
        :class="{ dot: building || hud.editing || !activeGun }"
      >
        <i /><i /><i /><i />
      </div>
    </template>
    <div
      v-if="lastHit"
      :key="lastHit.id"
      class="hitmarker"
      :class="{ head: lastHit.head, killed: lastHit.killed }"
    />
    <div
      v-for="hurt in hurts"
      :key="hurt.id"
      class="hurt"
    >
      <i
        v-if="hurt.angle !== null"
        :style="{ transform: `rotate(${hurt.angle}rad)` }"
      />
    </div>
    <span
      v-for="hit in hits"
      :key="hit.id"
      class="damage"
      :class="{ head: hit.head, shield: hit.shield }"
      :style="{ left: `${hit.x * 100}%`, top: `${hit.y * 100}%` }"
    >{{ hit.amount }}</span>
    <div
      v-if="hud.progress !== null"
      class="progress"
    >
      <i :style="{ transform: `scaleX(${hud.progress})` }" />
    </div>
    <div
      v-if="hud.target && !paused"
      class="target"
      :style="{ '--material': `var(--${hud.target.material})` }"
    >
      <div class="bar">
        <i :style="{ transform: `scaleX(${hud.target.hp / hud.target.maxHp})` }" />
      </div>
      {{ hud.target.hp }} / {{ hud.target.maxHp }}
    </div>

    <!-- Haut : score et zone -->
    <div
      v-if="match && hud.enemy"
      class="scoreboard"
    >
      <span class="side">Toi <b>{{ match.score.player }}</b></span>
      <span
        class="storm"
        :class="{ moving: match.stormMoving }"
      >{{ match.stormMoving ? 'La zone rétrécit' : 'Zone stable' }} {{ stormTime }}</span>
      <span class="side enemy"><b>{{ match.score.opponent }}</b> {{ hud.enemy.name }}</span>
    </div>
    <div class="stats">
      {{ hud.fps }} IPS · {{ hud.backend }}<template v-if="hud.infinite">
        · {{ hud.pieces }} pièces
      </template>
    </div>
    <ul class="kills">
      <li
        v-for="kill in kills"
        :key="kill.id"
      >
        <b v-if="kill.killer">{{ kill.killer }}</b> <span>{{ kill.weapon }}</span> <b>{{ kill.victim }}</b>
      </li>
    </ul>

    <!-- Touches utiles, juste à côté du réticule -->
    <div
      v-if="hud.editing && !paused"
      class="hints"
    >
      <span
        v-if="hud.editValid"
        class="confirm"
      ><kbd>{{ label('edit') }}</kbd> Valider</span>
      <span v-else-if="hud.editing === 'ramp'">Relie une autre case</span>
      <span
        v-else
        class="forbidden"
      >Forme interdite</span>
      <span><kbd>{{ label('aim') }}</kbd> Réinitialiser</span>
      <span v-if="hud.editing === 'ramp'"><kbd>{{ label('reload') }}</kbd> Tourner</span>
    </div>
    <div
      v-else-if="hud.door && !paused"
      class="hints"
    >
      <span><kbd>{{ label('door') }}</kbd> {{ hud.door === 'closed' ? 'Ouvrir' : 'Fermer' }}</span>
    </div>

    <!-- Bas gauche : vie et bouclier -->
    <div class="vitals">
      <div class="vital shield">
        <div class="bar">
          <i :style="{ transform: `scaleX(${hud.shield / 100})` }" />
        </div>
        <b>{{ hud.shield }}</b>
      </div>
      <div
        class="vital health"
        :class="{ low: hud.health <= 30 }"
      >
        <div class="bar">
          <i :style="{ transform: `scaleX(${hud.health / 100})` }" />
        </div>
        <b>{{ hud.health }}</b>
      </div>
    </div>

    <!-- Bas droite : matériaux, constructions, armes -->
    <div class="loadout">
      <div
        v-if="activeGun"
        class="ammo"
      >
        <b>{{ activeGun.ammo }}</b> / {{ hud.infinite ? '∞' : activeGun.reserve }}
      </div>
      <ul class="materials">
        <li
          v-for="material in MATERIAL_TYPES"
          :key="material"
          :class="{ active: building && hud.material === material }"
          :style="{ color: `var(--${material})` }"
        >
          <GameIcon :name="material" />
          <b>{{ hud.infinite ? '∞' : hud.resources[material] }}</b>
          <em
            v-for="gain in harvests.filter((h) => h.material === material)"
            :key="gain.id"
          >+{{ gain.amount }}</em>
        </li>
      </ul>
      <ul class="slots">
        <li
          v-for="piece in PIECE_TYPES"
          :key="piece"
          class="piece"
          :class="{ active: hud.piece === piece }"
        >
          <GameIcon :name="piece" />
          <kbd>{{ label(PIECE_ACTIONS[piece]) }}</kbd>
        </li>
      </ul>
      <ul class="slots">
        <li
          v-for="(slot, i) in hud.slots"
          :key="slot.id"
          :class="[slot.id, { active: !building && hud.activeSlot === i }]"
        >
          <GameIcon :name="slot.id" />
          <kbd>{{ label(SLOT_ACTIONS[i]!) }}</kbd>
          <small v-if="slot.id !== 'pickaxe'">{{ slot.ammo }}</small>
        </li>
      </ul>
    </div>

    <div
      v-if="banner && !paused"
      :key="banner.title"
      class="banner"
    >
      <strong class="title">{{ banner.title }}</strong>
      <span>{{ banner.text }}</span>
    </div>

    <!-- Pause -->
    <div
      v-if="paused"
      class="pause"
    >
      <SettingsPanel
        v-if="showSettings"
        @close="showSettings = false"
      />
      <div
        v-else
        class="panel"
      >
        <h1 class="title">
          {{ finished ? banner?.title : MODES[hud.mode].label }}
        </h1>
        <p
          v-if="match"
          class="score"
        >
          {{ match.score.player }} – {{ match.score.opponent }}, premier à {{ CONFIG.match.roundsToWin }} manches
        </p>
        <button
          v-if="finished"
          class="button primary"
          @click="$emit('restart'), $emit('resume')"
        >
          Rejouer
        </button>
        <button
          v-else
          class="button primary"
          @click="$emit('resume')"
        >
          Jouer
        </button>
        <button
          v-if="!finished"
          class="button"
          @click="$emit('restart')"
        >
          {{ match ? 'Recommencer la partie' : 'Tout effacer' }}
        </button>
        <button
          class="button"
          @click="showSettings = true"
        >
          Réglages et touches
        </button>
        <NuxtLink
          to="/"
          class="button"
        >Menu</NuxtLink>
        <dl class="controls">
          <div><dt>{{ label('selectWall') }} {{ label('selectFloor') }} {{ label('selectRamp') }} {{ label('selectRoof') }}</dt><dd>mur, sol, rampe, toit</dd></div>
          <div><dt>{{ label('toggleBuild') }}</dt><dd>armes / construction</dd></div>
          <div><dt>{{ label('aim') }}</dt><dd>viser, ou changer de matériau</dd></div>
          <div><dt>{{ label('edit') }}</dt><dd>éditer sa pièce visée</dd></div>
          <div><dt>{{ label('door') }}</dt><dd>ouvrir ou fermer une porte</dd></div>
          <div><dt>{{ label('reload') }}</dt><dd>recharger, ou tourner l'escalier</dd></div>
          <div><dt>{{ label('crouch') }}</dt><dd>s'accroupir, glisser en sprint</dd></div>
          <div v-if="hud.infinite">
            <dt>{{ label('destroy') }}</dt><dd>supprimer une pièce</dd>
          </div>
        </dl>
      </div>
    </div>
  </div>
</template>

<style scoped>
.hud {
  position: absolute;
  inset: 0;
  pointer-events: none;
  user-select: none;
  text-shadow: 0 2px 3px rgba(0, 0, 0, 0.55);
}
ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
b { font-weight: 800; }
.bar {
  overflow: hidden;
  background: rgba(8, 14, 34, 0.7);
}
.bar i {
  display: block;
  height: 100%;
  background: currentColor;
  transform-origin: left;
}

/* Réticule : l'écart suit la dispersion réelle (--spread, écrite par le moteur). */
.crosshair i {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 3px;
  height: 11px;
  margin: -5.5px -1.5px;
  background: #fff;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.55);
}
.crosshair i:nth-child(1) { transform: translateY(calc(-1 * var(--spread, 6px) - 6px)); }
.crosshair i:nth-child(2) { transform: translateY(calc(var(--spread, 6px) + 6px)); }
.crosshair i:nth-child(3) { transform: translateX(calc(-1 * var(--spread, 6px) - 6px)) rotate(90deg); }
.crosshair i:nth-child(4) { transform: translateX(calc(var(--spread, 6px) + 6px)) rotate(90deg); }
.crosshair.dot i { display: none; }
.crosshair.dot i:first-child {
  display: block;
  width: 7px;
  height: 7px;
  margin: -3.5px;
  border-radius: 50%;
  transform: none;
}
.scope {
  position: absolute;
  inset: 0;
  background:
    linear-gradient(#000, #000) center / 2px 100% no-repeat,
    linear-gradient(#000, #000) center / 100% 2px no-repeat,
    radial-gradient(circle at center, transparent 0 41vh, rgba(0, 0, 0, 0.96) 41.5vh);
}

.hitmarker {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 34px;
  height: 34px;
  margin: -17px;
  color: #fff;
  background:
    linear-gradient(45deg, transparent 47%, currentColor 47% 53%, transparent 53%),
    linear-gradient(-45deg, transparent 47%, currentColor 47% 53%, transparent 53%);
  mask: radial-gradient(circle, transparent 7px, #000 7.5px);
  animation: marker 0.22s ease-out forwards;
}
.hitmarker.head { color: var(--accent); }
.hitmarker.killed {
  color: var(--danger);
  animation-duration: 0.5s;
}
@keyframes marker {
  from { transform: scale(1.35); }
  60% { opacity: 1; }
  to { opacity: 0; transform: scale(0.9); }
}
.damage {
  position: absolute;
  margin: -46px 0 0 22px;
  font-size: 34px;
  font-weight: 800;
  font-style: italic;
  animation: damage 0.9s ease-out forwards;
}
.damage.shield { color: #6fd0ff; }
.damage.head {
  font-size: 44px;
  color: var(--accent);
}
@keyframes damage {
  from { transform: scale(1.5); }
  15% { transform: none; }
  60% { opacity: 1; }
  to { opacity: 0; transform: translateY(-46px); }
}
.hurt {
  position: absolute;
  inset: 0;
  background: radial-gradient(ellipse at center, transparent 55%, rgba(220, 20, 40, 0.42));
  animation: vanish 0.7s ease-out forwards;
}
.hurt i {
  position: absolute;
  top: calc(50% - 130px);
  left: calc(50% - 130px);
  width: 260px;
  height: 260px;
  border: 9px solid transparent;
  border-top-color: var(--danger);
  border-radius: 50%;
}
@keyframes vanish {
  40% { opacity: 1; }
  to { opacity: 0; }
}
.storm-veil {
  position: absolute;
  inset: 0;
  background: rgba(98, 45, 210, 0.3);
}

.progress {
  position: absolute;
  top: calc(50% + 62px);
  left: 50%;
  width: 150px;
  height: 7px;
  margin-left: -75px;
  background: rgba(8, 14, 34, 0.7);
}
.progress i {
  display: block;
  height: 100%;
  background: #fff;
  transform-origin: left;
}
.target {
  position: absolute;
  top: calc(50% + 84px);
  left: 50%;
  width: 150px;
  margin-left: -75px;
  font-size: 16px;
  text-align: center;
}
.target .bar {
  height: 7px;
  color: var(--material);
}

.scoreboard {
  position: absolute;
  top: 14px;
  left: 50%;
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  transform: translateX(-50%);
  white-space: nowrap;
}
.side {
  padding: 4px 16px;
  font-size: 20px;
  background: rgba(47, 127, 230, 0.85);
}
.side.enemy { background: rgba(216, 66, 79, 0.88); }
.side b { font-size: 26px; }
.storm {
  min-width: 170px;
  padding: 8px 14px;
  font-variant-numeric: tabular-nums;
  text-align: center;
  background: var(--panel);
}
.storm.moving { color: #cfa8ff; }
.stats {
  position: absolute;
  top: 12px;
  left: 14px;
  font-size: 14px;
  opacity: 0.8;
}
.kills {
  position: absolute;
  top: 74px;
  left: 14px;
  display: grid;
  gap: 4px;
  justify-items: start;
}
.kills li {
  padding: 4px 12px;
  background: var(--panel);
}
.kills span { opacity: 0.75; }

.hints {
  position: absolute;
  top: calc(50% + 22px);
  left: calc(50% + 34px);
  display: grid;
  gap: 5px;
  font-size: 15px;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9);
}
.hints span {
  display: flex;
  gap: 7px;
  align-items: center;
}
.hints kbd {
  position: static;
  min-width: 24px;
  padding: 1px 6px;
  color: #10202e;
  text-align: center;
  text-shadow: none;
  background: #fff;
  border-radius: 3px;
}
.hints .confirm kbd { background: #ffd23a; }
.hints .forbidden {
  padding: 1px 8px;
  background: rgba(214, 36, 56, 0.9);
}

.vitals {
  position: absolute;
  bottom: 26px;
  left: 28px;
  display: grid;
  gap: 7px;
  width: min(360px, 34vw);
}
.vital {
  display: grid;
  grid-template-columns: 1fr 48px;
  gap: 10px;
  align-items: center;
}
.vital .bar {
  height: 20px;
  transform: skewX(-12deg);
}
.vital .bar i { transition: transform 0.15s; }
.vital b { font-size: 26px; line-height: 1; }
.vital.shield .bar { color: var(--shield); }
.vital.health .bar { color: var(--health); }
.vital.health.low .bar { color: var(--danger); }

.loadout {
  position: absolute;
  right: 28px;
  bottom: 24px;
  display: grid;
  gap: 8px;
  justify-items: end;
}
.ammo { font-size: 24px; }
.ammo b { font-size: 46px; line-height: 0.9; }
.materials {
  display: flex;
  gap: 6px;
}
.materials li {
  position: relative;
  display: flex;
  gap: 6px;
  align-items: center;
  padding: 3px 10px 3px 6px;
  background: var(--panel);
  border-bottom: 3px solid transparent;
}
.materials li.active { border-color: currentColor; }
.materials svg { width: 30px; }
.materials b {
  min-width: 28px;
  color: #fff;
  text-align: right;
}
.materials em {
  position: absolute;
  right: 8px;
  bottom: 100%;
  font-weight: 800;
  animation: damage 1.1s ease-out forwards;
}
.slots {
  display: flex;
  gap: 6px;
}
.slots li {
  position: relative;
  display: grid;
  place-items: center;
  width: 62px;
  height: 58px;
  background: linear-gradient(transparent 40%, var(--tint, rgba(120, 140, 180, 0.4))), var(--panel);
  border: 2px solid var(--line);
  transition: transform 0.08s;
}
.slots li.piece {
  height: 46px;
  --tint: rgba(56, 176, 255, 0.35);
}
.slots .rifle { --tint: rgba(60, 140, 255, 0.6); }
.slots .shotgun { --tint: rgba(255, 140, 50, 0.6); }
.slots .smg { --tint: rgba(160, 90, 255, 0.6); }
.slots .sniper { --tint: rgba(90, 190, 90, 0.6); }
.slots .shield { --tint: rgba(60, 200, 255, 0.6); }
.slots li.active {
  border-color: #fff;
  transform: translateY(-7px);
}
.slots svg { width: 44px; }
.slots .piece svg { width: 34px; }
kbd {
  position: absolute;
  top: -2px;
  left: -2px;
  min-width: 18px;
  padding: 0 4px;
  font: inherit;
  font-size: 13px;
  text-align: center;
  text-shadow: none;
  color: #0c1a3a;
  background: #fff;
}
.slots small {
  position: absolute;
  right: 4px;
  bottom: 0;
  font-size: 15px;
}

.banner {
  position: absolute;
  top: 22%;
  left: 0;
  right: 0;
  display: grid;
  justify-items: center;
  font-size: 24px;
  animation: banner 0.25s ease-out;
}
.banner strong { font-size: clamp(56px, 10vw, 120px); }
@keyframes banner {
  from { opacity: 0; transform: scale(1.3); }
}

.pause {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  text-shadow: none;
  background: rgba(8, 16, 42, 0.62);
  pointer-events: auto;
}
.panel {
  display: grid;
  gap: 10px;
  width: min(420px, 92vw);
  max-height: 94vh;
  padding: 26px;
  overflow-y: auto;
  background: #13234f;
  border-radius: 6px;
}
.panel h1 { font-size: 52px; }
.score { margin: -4px 0 4px; }
.controls {
  display: grid;
  gap: 4px;
  margin: 8px 0 0;
}
.controls div {
  display: grid;
  grid-template-columns: 110px 1fr;
}
.controls dt {
  font-weight: 800;
  color: var(--accent);
}
.controls dd { margin: 0; }
@media (prefers-reduced-motion: reduce) {
  .banner { animation: none; }
}
@media (max-width: 900px) {
  .slots li { width: 48px; }
  .slots svg { width: 34px; }
}
</style>
