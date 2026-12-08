/**
 * components/EmbedGate.vue
 * @why Click-to-activate overlay for embedded maps (?interactive=click|none).
 *
 *       An iframe that captures wheel/drag gestures traps the host page's
 *       scroll. In `interactive=click` mode the map renders underneath a
 *       translucent veil that swallows the first gesture; activating it
 *       enables the map handlers. In `interactive=none` mode the veil stays
 *       and offers a link to the full interactive map instead.
 *
 *       The veil doubles as the poster state: hosts that lazy-mount the
 *       iframe (loading="lazy" / IntersectionObserver) get a fast first
 *       paint behind it while the map boots.
 *
 * @component EmbedGate
 * @emits activate — user asked to enable map gestures (click/Enter/Space)
 * @deps @/composables/useI18n, @/composables/useEmbedMode
 * @connections components/MapView2D.vue, docs/embed-mode.md
 */
<template>
  <div
    v-if="!activated"
    class="absolute inset-0 z-[var(--z-map-ui-controls)] flex items-center justify-center bg-black/45 backdrop-blur-[2px] cursor-pointer select-none"
    role="button"
    tabindex="0"
    :aria-label="t('embed.tapToInteract')"
    @click="activate"
    @keydown.enter.prevent="activate"
    @keydown.space.prevent="activate"
  >
    <div class="flex flex-col items-center gap-3 px-6 text-center pointer-events-none">
      <span class="flex h-14 w-14 items-center justify-center rounded-full border border-white/25 bg-black/70 shadow-lg">
        <svg xmlns="http://www.w3.org/2000/svg" class="h-6 w-6 text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M9 11.5V6a1.5 1.5 0 0 1 3 0v5.5" />
          <path d="M12 11.5V5a1.5 1.5 0 0 1 3 0v6.5" />
          <path d="M15 11.5a1.5 1.5 0 0 1 3 0V13" />
          <path d="M18 13a5.5 5.5 0 0 1-5.5 5.5h-1.1a5.5 5.5 0 0 1-4.4-2.2l-2.4-3.2a1.5 1.5 0 0 1 2.4-1.8L9 13.5" />
        </svg>
      </span>
      <span class="text-sm font-semibold text-white drop-shadow">{{ t('embed.tapToInteract') }}</span>
      <a
        v-if="fullMapUrl"
        :href="fullMapUrl"
        target="_blank"
        rel="noopener noreferrer"
        class="pointer-events-auto text-xs font-medium text-white/80 underline underline-offset-2 hover:text-white"
        @click.stop
      >{{ t('embed.openFullMap') }}</a>
    </div>
  </div>
</template>

<script setup lang="ts">
const props = withDefaults(defineProps<{ mode?: 'click' | 'none' }>(), { mode: 'click' })
const emit = defineEmits<{ activate: [] }>()

const { t } = useI18n()

// In `none` mode the veil never lifts: activation is not allowed, only the
// full-map link remains. In `click` mode the first gesture lifts the veil.
const activated = ref(false)

const fullMapUrl = computed(() => {
  if (import.meta.client !== true) return ''
  const url = new URL(window.location.href)
  // A clean URL keeps the full view free of every embed-only override.
  for (const key of ['embed', 'embedded', 'iframe', 'eg-embed', 'hideAll', 'no-control', 'controls', 'header', 'panels', 'legend', 'interactive']) {
    url.searchParams.delete(key)
  }
  return url.toString()
})

function activate() {
  if (props.mode === 'none') return
  if (activated.value) return
  activated.value = true
  emit('activate')
}
</script>
