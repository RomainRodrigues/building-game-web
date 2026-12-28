<script setup lang="ts">
import type { PieceType } from '~/game/build/BuildGrid'
import type { MaterialType } from '~/game/build/materials'
import type { ItemId } from '~/game/combat/items'

defineProps<{ name: ItemId | PieceType | MaterialType }>()

/** Silhouettes en 48 x 32, dessinées dans la couleur du texte. */
const PATHS: Record<ItemId | PieceType | MaterialType, string> = {
  pickaxe: 'M12 28 27 11l3 3-15 17zM17 5c9-3 18 2 21 13-5-5-9-7-13-7z',
  rifle: 'M3 13h7l3-3h17v2h15v3H31v3h-6l-2 8h-5l1-8h-5l-3 5H6l1-5H3z',
  shotgun: 'M2 17l10-6h34v3H30v3H17l-8 6H2zM24 18h10v3H24z',
  smg: 'M7 10h26v2h8v3h-8v3h-9v10h-6V18h-4l-2 6H8l1-6H7z',
  sniper: 'M1 16l11-4h9l1-1h-3V7h13v4h-3l1 1h17v2H31v3H19l-3 5h-4l1-5-7 4H1z',
  shield: 'M20 3h8v4l-1 1v4a10 10 0 1 1-6 0V8l-1-1z',
  wall: 'M8 3h32v26H8zM11 6v9h12V6zm15 0v9h11V6zM11 18v8h5v-8zm8 0v8h11v-8zm14 0v8h4v-8z',
  floor: 'M24 8 45 18 24 28 3 18z',
  ramp: 'M5 28h38V5h-8v6h-8v6h-8v6H5z',
  roof: 'M24 4 45 26H3zM24 9l-6 13h12z',
  wood: 'M6 8h36v6H6zm0 9h36v6H6zM12 9.500h9v2h-9zm14 9h9v2h-9z',
  stone: 'M5 6h17v9H5zm20 0h18v9H25zM5 18h9v9H5zm12 0h16v9H17zm19 0h7v9h-7z',
  metal: 'M10 6h28l5 20H5zM15 10l-2 12h4l1-12zm8 0v12h3V10zm8 0 1 12h4l-2-12z',
}
</script>

<template>
  <svg
    viewBox="0 0 48 32"
    fill="currentColor"
    fill-rule="evenodd"
    aria-hidden="true"
  ><path :d="PATHS[name]" /></svg>
</template>
