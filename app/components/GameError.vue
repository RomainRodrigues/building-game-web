<script setup lang="ts">
const props = defineProps<{ error: Error }>()
defineEmits<{ retry: [] }>()

/** Présent seulement si le navigateur refuse la 3D (`GraphicsUnavailableError`). */
const reasons = computed(() => ('reasons' in props.error ? props.error.reasons as readonly string[] : null))
</script>

<template>
  <div class="panel">
    <h1 class="title">
      Impossible de démarrer
    </h1>
    <p>{{ error.message }}</p>
    <ol v-if="reasons">
      <li>Ouvre le jeu dans Chrome ou Edge à jour, sur un ordinateur.</li>
      <li>Dans les paramètres du navigateur, section Système, active l'accélération matérielle (ou graphique).</li>
      <li>Ferme complètement le navigateur, puis rouvre-le.</li>
    </ol>
    <button
      class="button primary"
      @click="$emit('retry')"
    >
      Réessayer
    </button>
    <NuxtLink
      to="/"
      class="button"
    >Menu</NuxtLink>
    <details v-if="reasons">
      <summary>Détails techniques</summary>
      <p
        v-for="reason in reasons"
        :key="reason"
      >
        {{ reason }}
      </p>
    </details>
  </div>
</template>

<style scoped>
.panel {
  display: grid;
  gap: 12px;
  width: min(560px, 92vw);
  max-height: 94vh;
  padding: 26px;
  overflow-y: auto;
  font-size: 19px;
  background: #13234f;
  border-radius: 6px;
}
.panel h1 { font-size: 46px; }
p, ol { margin: 0; }
ol {
  display: grid;
  gap: 6px;
  padding-left: 24px;
}
details {
  font-size: 15px;
  overflow-wrap: anywhere;
  user-select: text;
}
</style>
