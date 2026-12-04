/**
 * components/SpeciesPanel.vue
 * @why Endangered species detail panel — shows IUCN status, population, habitat, threats
 * @component SpeciesPanel
 * @emits speciesSelected: [species: SpeciesIndexItem]
 * @deps vue (ref, watch, nextTick, onMounted, onBeforeUnmount); gsap (gsap); @/composables/useSpeciesPanel (useSpeciesPanel); @/lib/map-utils (GROUP_COLORS); @/composables/useI18n (useI18n)
 */
<script setup lang="ts">

import Icon from './Icon.vue'
import { gsap } from 'gsap'
import type { SpeciesIndexItem } from '@/composables/useGeoJSONMarkers'
import { useSpeciesPanel } from '@/composables/useSpeciesPanel'
import { GROUP_COLORS } from '@/lib/map-utils'
import { getThumbnailUrl } from '@/lib/image-utils'
import { useI18n } from '@/composables/useI18n'
import { useFocusTrap } from '@/composables/useFocusTrap'

const { t } = useI18n()
const { isOpen, speciesList, coordinate, closePanel } = useSpeciesPanel()

// Thumbnails live in the EG-Maps-images repo (thumb/<name>.webp); the raw
// imageUrl points at a .jpg that is not deployed, so resolve via the helper.
const baseURL = (useRuntimeConfig().app.baseURL || '/').replace(/\/$/, '')
function panelThumb(imageUrl: string): string {
  return getThumbnailUrl(imageUrl, 64, baseURL ? `${baseURL}/` : '/')
}

const panelRef = ref<HTMLElement | null>(null)
const listRef = ref<HTMLElement | null>(null)
const backdropRef = ref<HTMLElement | null>(null)
let panelAnim: gsap.core.Timeline | null = null
function handleAnimationVisibility() {
  if (document.hidden) gsap.ticker.sleep()
  else gsap.ticker.wake()
}
useFocusTrap(panelRef, { active: isOpen })

watch(isOpen, (open) => {
  if (open) {
    nextTick(() => {
      if (panelRef.value && backdropRef.value) {
        panelAnim?.kill()
        panelAnim = gsap.timeline({ paused: true })
        gsap.set(panelRef.value, { x: '-100%', opacity: 0 })
        gsap.set(backdropRef.value, { opacity: 0 })

        panelAnim
          .to(backdropRef.value, { opacity: 1, duration: 0.3, ease: 'power2.out' })
          .to(panelRef.value, { x: '0%', opacity: 1, duration: 0.4, ease: 'power3.out' }, '-=0.15')
        panelAnim.play()

        animateList()
      }
    })
  }
})

function animateList() {
  if (!listRef.value) return
  const cards = listRef.value.querySelectorAll('.species-card')
  if (!cards.length) return
  gsap.fromTo(
    cards,
    { opacity: 0, x: -20 },
    {
      opacity: 1,
      x: 0,
      duration: 0.25,
      stagger: 0.02,
      ease: 'power2.out',
    }
  )
}

function handleBackdropClick() {
  closePanel()
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') closePanel()
}

const emit = defineEmits<{
  speciesSelected: [species: SpeciesIndexItem]
}>()

function selectSpecies(species: SpeciesIndexItem) {
  emit('speciesSelected', species)
}

onMounted(() => {
  document.addEventListener('keydown', handleKeydown)
  document.addEventListener('visibilitychange', handleAnimationVisibility)
  if (document.hidden) gsap.ticker.sleep()
})

onBeforeUnmount(() => {
  panelAnim?.kill()
  document.removeEventListener('keydown', handleKeydown)
  document.removeEventListener('visibilitychange', handleAnimationVisibility)
})

</script>

<template>
  <Teleport to="body">
    <Transition name="panel-fade">
      <div
        v-if="isOpen"
        ref="backdropRef"
        class="fixed inset-0 z-[9998] bg-black/50"
        aria-hidden="true"
        @click="handleBackdropClick"
      />
    </Transition>
    <Transition name="panel-slide">
      <div
        v-if="isOpen"
        ref="panelRef"
        class="fixed top-0 left-0 h-full w-full max-w-[min(26.25rem,90vw)] z-[9999] bg-[var(--bg-primary)] border-r border-[var(--border-color)] flex flex-col shadow-2xl"
        style="padding-left: env(safe-area-inset-left, 0px)"
        role="dialog"
        aria-modal="true"
        aria-labelledby="species-panel-title"
      >
        
        <div class="flex items-center justify-between px-fluid-md py-fluid-sm border-b border-[var(--border-color)] shrink-0">
          <div class="min-w-0 flex-1">
            <h2 id="species-panel-title" class="text-fluid-sm font-semibold text-[var(--text-primary)] truncate">
              {{ speciesList.length }} {{ t('species.panelTitle') }}
            </h2>
            <p v-if="coordinate" class="text-fluid-xs text-[var(--text-muted)] mt-0.5">
              {{ coordinate.lat.toFixed(2) }}, {{ coordinate.lng.toFixed(2) }}
            </p>
          </div>
          <button
            class="w-8 h-8 flex items-center justify-center rounded-lg bg-[var(--input-bg)] hover:bg-[var(--tool-btn-active-bg)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors shrink-0 ml-3"
            @click="closePanel"
            :aria-label="t('general.close')"
          >
            <Icon name="tabler:trash-x" class="h-4 w-4" />
          </button>
        </div>

        
        <div ref="listRef" class="flex-1 overflow-y-auto px-fluid-sm py-fluid-sm space-y-1.5 scrollbar-thin">
          <button
            type="button"
            v-for="s in speciesList"
            :key="s.id"
            class="species-card w-full flex items-center gap-3 px-3 py-2.5 rounded-xl bg-[var(--input-bg)] hover:bg-[var(--tool-btn-active-bg)] transition-colors text-left cursor-pointer border border-transparent hover:border-[var(--border-color)]"
            @click="selectSpecies(s)"
          >
            
            <div
              class="w-10 h-10 rounded-lg shrink-0 bg-[var(--input-bg)] overflow-hidden"
              :style="{ borderLeft: `3px solid ${GROUP_COLORS[s.taxonomicGroup] ?? 'var(--danger)'}` }"
            >
              <img
                v-if="s.imageUrl"
                :src="panelThumb(s.imageUrl)"
                :alt="s.commonName"
                class="w-full h-full object-cover"
                loading="lazy"
                @error="($event.target as HTMLImageElement).style.display = 'none'"
              />
            </div>

            
            <div class="min-w-0 flex-1">
              <div class="text-fluid-sm font-medium text-[var(--text-primary)] truncate">{{ s.commonName }}</div>
              <div class="text-fluid-xs text-[var(--text-muted)] truncate italic">{{ s.scientificName }}</div>
            </div>

            
            <div
              class="shrink-0 text-[clamp(10px,1.5vw,13px)] font-bold px-1.5 py-0.5 rounded"
              :style="{
                color: GROUP_COLORS[s.taxonomicGroup] ?? 'var(--danger)',
                background: `${GROUP_COLORS[s.taxonomicGroup] ?? 'var(--danger)'}20`,
              }"
            >
              {{ s.category }}
            </div>
          </button>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.scrollbar-thin::-webkit-scrollbar {
  width: 4px;
}
.scrollbar-thin::-webkit-scrollbar-track {
  background: transparent;
}
.scrollbar-thin::-webkit-scrollbar-thumb {
  background: var(--border-color);
  border-radius: 4px;
}
.scrollbar-thin::-webkit-scrollbar-thumb:hover {
  background: var(--text-muted);
}

.panel-fade-enter-active,
.panel-fade-leave-active {
  transition: opacity 0.3s ease;
}
.panel-fade-enter-from,
.panel-fade-leave-to {
  opacity: 0;
}

.panel-slide-enter-active {
  transition: transform 0.35s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.25s ease;
}
.panel-slide-leave-active {
  transition: transform 0.2s ease, opacity 0.2s ease;
}
.panel-slide-enter-from {
  transform: translateX(-100%);
  opacity: 0;
}
.panel-slide-leave-to {
  transform: translateX(-100%);
  opacity: 0;
}
.species-card:focus-visible,
[role="dialog"] button:focus-visible {
  outline: 2px solid var(--text-primary);
  outline-offset: 2px;
}
</style>
