/**
 * components/MapView2D.vue
 * @why 2D map container — instantiates UnifiedMap with dataset-appropriate configuration
 * @component MapView2D
 * @emits mapInit: [map: maplibregl.Map]
 * @deps vue (ref, watch, computed, defineAsyncComponent); @/composables/useMapBase (useMapBase); ~/composables/useSpeciesData (useSpeciesIndex)
 */
<template>
  <div id="main-content" tabindex="-1" class="w-full h-[100svh] relative overflow-hidden bg-black focus:outline-none" role="main" :aria-label="t('globe.view2D')">
    <div v-if="!runtime.online && !hideAll" class="absolute top-3 left-1/2 -translate-x-1/2 z-[var(--z-map-banner)] rounded-full border border-amber-400/40 bg-black/80 px-3 py-1.5 text-xs text-amber-200 backdrop-blur-sm" role="status">
      {{ t('mapControls.offlineCachedData') }}
    </div>
    <button v-if="!hideControls && !hideAll && !nearbyOpen" type="button" class="absolute left-[max(0.5rem,env(safe-area-inset-left))] top-[clamp(4.25rem,11vh,6rem)] z-[var(--z-map-ui-controls)] min-h-11 rounded-full border border-cyan-300/30 bg-black/90 px-3 text-xs font-bold text-cyan-100 shadow-lg backdrop-blur-sm sm:left-auto sm:top-[max(1rem,env(safe-area-inset-top))] sm:right-[max(1rem,env(safe-area-inset-right))]" aria-haspopup="dialog" :aria-label="t('mapControls.nearbyLabel')" @click="nearbyOpen = true"><span aria-hidden="true">⌖</span> {{ t('mapControls.nearby') }}</button>
    <NearbyPanel v-if="nearbyOpen" :projects="projectsData" :crew-locations="visibleCrewLocations" @close="nearbyOpen = false" @navigate="navigateToLocation" />
    
    <Transition name="fade">
      <div v-if="isLoading" class="absolute inset-0 z-[100] bg-black/95 flex flex-col items-center justify-center" role="status" aria-live="polite" aria-busy="true">
        <div class="relative mb-5 xs:mb-6">
          <svg xmlns="http://www.w3.org/2000/svg" class="w-16 xs:w-20 h-16 xs:h-20 text-white" viewBox="0 0 24 24">
            <path d="M0 0h24v24H0z" fill="none" />
            <path fill="currentColor" d="M20.27,4.74a4.93,4.93,0,0,1,1.52,4.61,5.32,5.32,0,0,1-4.1,4.51,5.12,5.12,0,0,1-5.2-1.5,5.53,5.53,0,0,0,6.13-1.48A5.66,5.66,0,0,0,20.27,4.74ZM12.32,11.53a5.49,5.49,0,0,0-1.47-6.2A5.57,5.57,0,0,0,4.71,3.72,5.17,5.17,0,0,1,9.53,2.2,5.52,5.52,0,0,1,13.9,6.45,5.28,5.28,0,0,1,12.32,11.53ZM19.2,20.29a4.92,4.92,0,0,1-4.72,1.49,5.32,5.32,0,0,1-4.34-4.05A5.2,5.2,0,0,1,11.6,12.5a5.6,5.6,0,0,0,1.51,6.13A5.63,5.63,0,0,0,19.2,20.29ZM3.79,19.38A5.18,5.18,0,0,1,2.32,14a5.3,5.3,0,0,1,4.59-4,5,5,0,0,1,4.58,1.61,5.55,5.55,0,0,0-6.32,1.69A5.46,5.46,0,0,0,3.79,19.38ZM12.23,12a5.11,5.11,0,0,0,3.66-5,5.75,5.75,0,0,0-3.18-6,5,5,0,0,1,4.42,2.3,5.21,5.21,0,0,1,.24,5.92A5.4,5.4,0,0,1,12.23,12ZM11.76,12a5.18,5.18,0,0,0-3.68,5.09,5.58,5.58,0,0,0,3.19,5.79c-1,.35-2.9-.46-4-1.68A5.51,5.51,0,0,1,11.76,12ZM23,12.63a5.07,5.07,0,0,1-2.35,4.52,5.23,5.23,0,0,1-5.91.2,5.24,5.24,0,0,1-2.67-4.77,5.51,5.51,0,0,0,5.45,3.33A5.52,5.52,0,0,0,23,12.63ZM1,11.23a5,5,0,0,1,2.49-4.5,5.23,5.23,0,0,1,5.81-.06,5.3,5.3,0,0,1,2.61,4.74A5.56,5.56,0,0,0,6.56,8.06,5.71,5.71,0,0,0,1,11.23Z">
              <animateTransform attributeName="transform" dur="1.5s" repeatCount="indefinite" type="rotate" values="0 12 12;360 12 12" />
            </path>
          </svg>
        </div>
        <p class="text-white font-medium mb-1.5 xs:mb-2 text-sm xs:text-base">{{ t('general.loading') }}</p>
        <p class="text-gray-500 text-xs xs:text-sm">{{ t('globe.preparingData', { dataset: activeDataset === 'project-grants' ? t('home.projectGrants').toLowerCase() : activeDataset === 'endangered-species' ? t('home.species').toLowerCase() : activeDataset === 'active-crews' ? t('nav.activeCrews') : t('home.observatoryOfVulcan').toLowerCase() }) }}</p>
        <div class="mt-3 xs:mt-4 flex gap-1">
          <div class="w-2 h-2 rounded-full bg-white/50 animate-bounce stagger-1" />
          <div class="w-2 h-2 rounded-full bg-white/50 animate-bounce stagger-2" />
          <div class="w-2 h-2 rounded-full bg-white/50 animate-bounce stagger-3" />
        </div>
      </div>
    </Transition>

    
    <Transition name="fade">
      <div v-if="showDataLoading" class="absolute bottom-4 left-1/2 -translate-x-1/2 z-[99] flex items-center gap-2 px-3 py-2 rounded-lg bg-black backdrop-blur-sm border border-cyan-800/40 pointer-events-none">
        <svg xmlns="http://www.w3.org/2000/svg" class="w-3 h-3 text-cyan-400" viewBox="0 0 24 24">
          <path d="M0 0h24v24H0z" fill="none" />
          <path fill="currentColor" d="M20.27,4.74a4.93,4.93,0,0,1,1.52,4.61,5.32,5.32,0,0,1-4.1,4.51,5.12,5.12,0,0,1-5.2-1.5,5.53,5.53,0,0,0,6.13-1.48A5.66,5.66,0,0,0,20.27,4.74ZM12.32,11.53a5.49,5.49,0,0,0-1.47-6.2A5.57,5.57,0,0,0,4.71,3.72,5.17,5.17,0,0,1,9.53,2.2,5.52,5.52,0,0,1,13.9,6.45,5.28,5.28,0,0,1,12.32,11.53ZM19.2,20.29a4.92,4.92,0,0,1-4.72,1.49,5.32,5.32,0,0,1-4.34-4.05A5.2,5.2,0,0,1,11.6,12.5a5.6,5.6,0,0,0,1.51,6.13A5.63,5.63,0,0,0,19.2,20.29ZM3.79,19.38A5.18,5.18,0,0,1,2.32,14a5.3,5.3,0,0,1,4.59-4,5,5,0,0,1,4.58,1.61,5.55,5.55,0,0,0-6.32,1.69A5.46,5.46,0,0,0,3.79,19.38ZM12.23,12a5.11,5.11,0,0,0,3.66-5,5.75,5.75,0,0,0-3.18-6,5,5,0,0,1,4.42,2.3,5.21,5.21,0,0,1,.24,5.92A5.4,5.4,0,0,1,12.23,12ZM11.76,12a5.18,5.18,0,0,0-3.68,5.09,5.58,5.58,0,0,0,3.19,5.79c-1,.35-2.9-.46-4-1.68A5.51,5.51,0,0,1,11.76,12ZM23,12.63a5.07,5.07,0,0,1-2.35,4.52,5.23,5.23,0,0,1-5.91.2,5.24,5.24,0,0,1-2.67-4.77,5.51,5.51,0,0,0,5.45,3.33A5.52,5.52,0,0,0,23,12.63ZM1,11.23a5,5,0,0,1,2.49-4.5,5.23,5.23,0,0,1,5.81-.06,5.3,5.3,0,0,1,2.61,4.74A5.56,5.56,0,0,0,6.56,8.06,5.71,5.71,0,0,0,1,11.23Z">
            <animateTransform attributeName="transform" dur="1.5s" repeatCount="indefinite" type="rotate" values="0 12 12;360 12 12" />
          </path>
        </svg>
        <span class="text-xs text-cyan-300 font-medium whitespace-nowrap">{{ dataStatusText }}</span>
      </div>
    </Transition>

    <div class="absolute inset-0 bg-black/5 dark:bg-white/5 pointer-events-none" :style="{ zIndex: 'var(--z-map-effects)' }" />
    <div class="absolute inset-0 pointer-events-none opacity-[0.03]" :style="{ zIndex: 'calc(var(--z-map-effects) + 1)', backgroundImage: `image-set(url(${baseURL}grid-overlay.webp) type('image/webp') 1x, url(${baseURL}grid-overlay.webp) type('image/webp') 2x, url(${baseURL}grid-overlay.png) type('image/png') 1x, url(${baseURL}grid-overlay.png) type('image/png') 2x)`, backgroundRepeat: 'repeat' }" />
    <div aria-hidden="true" class="absolute inset-0 pointer-events-none opacity-[0.015]" :style="{ zIndex: 'calc(var(--z-map-effects) + 3)', backgroundImage: `image-set(url(${baseURL}scanline.gif) 1x, url(${baseURL}scanline.gif) 2x)`, backgroundRepeat: 'repeat' }" />
    <div aria-hidden="true" class="absolute inset-0 pointer-events-none" :style="{ zIndex: 'var(--z-map-overlays)', boxShadow: 'inset 0 0 clamp(30px, 8vw, 100px) clamp(5px, 2vw, 15px) rgba(0,0,0,0.5)' }" />

    <canvas v-if="showHexCanvas" ref="hexCanvasRef" aria-hidden="true" class="absolute inset-0 w-full h-full pointer-events-none opacity-20" :style="{ zIndex: 'var(--z-map-hex-grid)' }" />

    <div aria-hidden="true" class="absolute inset-0 overflow-hidden pointer-events-none" :style="{ zIndex: 'var(--z-map-effects)' }">
      <div :class="`absolute top-0 left-0 w-full h-full ${isMobile ? 'opacity-5' : 'opacity-10'}`">
        <div class="absolute top-0 left-0 w-1/3 h-1/3 bg-cyan-500/20 blur-3xl animate-pulse-slow" />
        <template v-if="!isMobile">
          <div class="absolute bottom-0 right-0 w-1/3 h-1/3 bg-purple-500/20 blur-3xl animate-pulse-slow-delay" />
          <div class="absolute top-1/2 right-1/4 w-1/4 h-1/4 bg-pink-500/20 blur-3xl animate-pulse-slow-delay-2" />
        </template>
      </div>
    </div>

    <div v-if="isMobile && !hideAll" class="absolute top-[clamp(5rem,13vh,6.5rem)] left-1/2 -translate-x-1/2 pointer-events-none px-2 sm:px-3" :style="{ zIndex: 'var(--z-map-banner)' }">
      <img :src="`${baseURL}white-banner.png`" alt="Earth Guardians" class="h-auto w-auto max-h-[10vh] xs:max-h-[12vh] max-w-[clamp(10rem,24vw,16rem)] object-contain" loading="lazy" />
    </div>
    <div v-else-if="!hideAll" class="absolute top-1/2 -translate-y-1/2 pointer-events-none hidden lg:block" :class="hideControls ? '-left-4' : 'left-0'" :style="{ zIndex: 'var(--z-map-banner)' }">
      <img :src="`${baseURL}white-banner.png`" alt="Earth Guardians" class="h-auto w-auto max-h-[15vh] max-w-[clamp(10rem,24vw,16rem)] -rotate-90 origin-center" loading="lazy" />
    </div>

    <div ref="mapContainerRef" tabindex="0" role="region" :aria-label="t('globe.view2D')" :aria-busy="isLoading" class="absolute top-0 right-0 bottom-0 w-auto transition-[left] duration-200 ease-out focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400" :style="{ left: clusterPanelOpen ? 'min(360px, 88vw)' : '0', zIndex: 'var(--z-map-base)' }" />
    <EmbedGate v-if="embedMode.interactive.value !== 'always'" :mode="embedMode.interactive.value" @activate="activateEmbed" />
    <Teleport to="body">
      <ClusterResultsPanel
        v-if="clusterPanelOpen"
        :items="clusterPanelItems"
        :dataset-label="clusterPanelDataset"
        @close="closeClusterPanel"
        @select="selectClusterItem"
      />
    </Teleport>
    <slot name="overlays" />

    

    <ProjectFilterPanel v-if="activeDataset === 'project-grants' && showFilterPanel && !embedMode.panelsOff.value" :projects="projectsData" @filter-change="handleProjectFilterChange" @close="showFilterPanel = false" />
    <SpeciesFilterPanel v-if="activeDataset === 'endangered-species' && showFilterPanel && !embedMode.panelsOff.value" ref="speciesFilterPanelRef" :species="speciesIndexData" @filter-change="handleFilterChange" @group-selection-change="handleSpeciesGroupSelection" @close="showFilterPanel = false" />

    <DataBubble v-if="!hideAll && !embedMode.legendOff.value && activeDataset !== 'vulcan-observatory'" :mode="activeDataset === 'endangered-species' ? 'species' : activeDataset === 'active-crews' ? 'crews' : 'projects'" :selected-groups="selectedSpeciesGroups" :selected-crew-statuses="selectedCrewStatuses" :projects="visibleProjects" :crews="crewsData" :crew-locations="crewLocationsData" position-top="auto" :position-bottom="isMobile ? 'clamp(5.5rem,12vh,7rem)' : 'clamp(1rem, 4vh, 2rem)'" @toggle-group="toggleLegendGroup" @toggle-crew-status="toggleCrewStatus" />

    <MapControls v-if="activeDataset !== 'vulcan-observatory' && !hideAll && !embedMode.controlsOff.value" :is-globe-view="false" :show-hex-grid="showHexGrid" :hex-grid-mode="hexGridMode" :geo-hex-stats="geoHexStats" :show-connections="showConnections" :share-copied="shareCopied" :dataset="activeDataset" :projects="activeDataset === 'project-grants' ? visibleProjects : undefined" :crews="activeDataset === 'active-crews' ? crewsData : undefined" :species="activeDataset === 'endangered-species' ? speciesIndexData : undefined" :filter-open="showFilterPanel" :is-embed="hideControls" @toggle-hex-grid="toggleHexGridMode" @toggle-connections="toggleConnections" @toggle-filter="!hideControls && (showFilterPanel = !showFilterPanel)" @search-open-change="handleSearchOpenChange" @navigate="navigateToLocation" @share="shareMap" @export="exportMapImage" @export-data="exportVisibleData" :style="{ zIndex: 'var(--z-map-ui-controls)' }" />

    <Transition name="fade">
      <div v-if="hasError" class="absolute inset-0 bg-black/95 backdrop-blur-sm flex flex-col items-center justify-center text-white z-[var(--z-map-error-overlay)]" role="alert" aria-live="assertive">
        <div class="relative mb-6">
          <div class="w-16 h-16 rounded-full bg-[var(--text-primary)]/10 animate-pulse" />
          <Icon name="tabler:alert-triangle" class="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 h-8 w-8 text-[var(--text-primary)]" />
        </div>
        <p class="text-gray-400 mb-4 text-center px-4 max-w-md">{{ errorMessage || t('globe.connectionError') }}</p>
        <button v-if="!noWebglSupport" type="button" @click="() => { hasError = false; initMap(true) }" class="px-6 py-2.5 bg-[var(--text-primary)] text-[var(--bg-primary)] rounded-lg font-medium hover:opacity-80 transition-all duration-300 flex items-center gap-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 focus-visible:ring-offset-2 focus-visible:ring-offset-black">
          <Icon name="tabler:refresh" class="h-4 w-4" />
          {{ t('globe.tryAgain') }}
        </button>
      </div>
    </Transition>

    
    <Teleport to="body">
    <Transition name="scale-fade">
      <div v-if="showSpeciesOverlay" ref="speciesOverlayRef" class="species-popup-overlay-fixed" role="dialog" aria-modal="true" :aria-label="speciesData?.commonName || t('nav.endangeredSpecies')" @click.self="closeSpeciesOverlay" @keydown.esc="closeSpeciesOverlay">
        <button ref="speciesCloseBtnRef" class="species-popup-close-btn-fixed" @click="closeSpeciesOverlay" :aria-label="t('general.close')"><Icon name="tabler:trash-x" class="h-6 w-6" /></button>
        <div v-if="availablePopupLocales.length > 0" class="species-popup-lang-bar">
          <button v-for="loc in availablePopupLocales" :key="loc" :lang="loc" class="species-popup-lang-btn" :class="{ active: popupLocale === loc }" @click="popupLocale = loc">{{ (localeNames as Record<string, string>)[loc] || loc }}</button>
        </div>
        <div class="species-popup-content-fixed">
          <MapSpeciesPopup :species="speciesData" />
        </div>
      </div>
    </Transition>

    
    <Transition name="scale-fade">
      <div v-if="showProjectOverlay" ref="projectOverlayRef" class="project-popup-overlay-fixed" role="dialog" aria-modal="true" :aria-label="projectData?.project_title || t('home.projectGrants')" @click.self="closeProjectOverlay" @keydown.esc="closeProjectOverlay">
        <button ref="projectCloseBtnRef" class="project-popup-close-btn-fixed" @click="closeProjectOverlay" :aria-label="t('general.close')"><Icon name="tabler:trash-x" class="h-6 w-6" /></button>
        <div class="project-popup-content-fixed">
          <MapProjectPopup :project="projectData" />
        </div>
      </div>
    </Transition>

    
    <Transition name="scale-fade">
      <div v-if="showCrewOverlay" ref="crewOverlayRef" class="crew-popup-overlay-fixed" role="dialog" aria-modal="true" :aria-label="crewOverlayLabel" @click.self="closeCrewOverlay" @keydown.esc="closeCrewOverlay">
        <button ref="crewCloseBtnRef" class="crew-popup-close-btn-fixed" @click="closeCrewOverlay" :aria-label="t('general.close')"><Icon name="tabler:trash-x" class="h-6 w-6" /></button>
        <div class="crew-popup-content-fixed">
          <MapCrewPopup :crew="crewData" :is-location="isCrewLocationData" :projects="visibleProjects" :crew-locations="visibleCrewLocations" @select-crew="openCrewLocationOverlay" @fly-to-project="(lat, lng) => navigateToLocation(lat, lng)" />
        </div>
      </div>
    </Transition>

    </Teleport>

    <SpeciesPanel v-if="!embedMode.panelsOff.value" @species-selected="handleSpeciesSelected" />
    <ImportDataWidget v-if="!hideAll && !embedMode.panelsOff.value" />
  </div>
</template>

<script setup lang="ts">

import Icon from '~/components/Icon.vue'
import type maplibregl from 'maplibre-gl'
import type { MapBaseProps } from '@/composables/useMapBase'
import { useMapBase } from '@/composables/useMapBase'
import { useSpeciesIndex } from '~/composables/useSpeciesData'
import { useMapCustomLayers } from '~/composables/useMapCustomLayers'
import { useAppRuntime } from '~/composables/useAppRuntime'
import ImportDataWidget from '~/components/ImportDataWidget.vue'
import EmbedGate from '~/components/EmbedGate.vue'
import ClusterResultsPanel, { type ClusterResultItem } from '~/components/map/ClusterResultsPanel.vue'
import NearbyPanel from '~/components/map/NearbyPanel.vue'
import MapRuntimeError from '~/components/map/MapRuntimeError.vue'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asyncMapComponent(loader: () => Promise<any>) {
  return defineAsyncComponent({
    loader,
    delay: 120,
    timeout: 20000,
    errorComponent: MapRuntimeError,
    onError(error, retry, fail, attempts) {
      console.error('[EG Maps] async map component failed', { error, attempts })
      if (attempts < 2) retry()
      else fail()
    },
  })
}

const SpeciesFilterPanel = asyncMapComponent(() => import('~/components/SpeciesFilterPanel.vue'))
const ProjectFilterPanel = asyncMapComponent(() => import('~/components/ProjectFilterPanel.vue'))
const DataBubble = asyncMapComponent(() => import('~/components/DataBubble.vue'))
const MapControls = asyncMapComponent(() => import('~/components/MapControls.vue'))
const SpeciesPanel = asyncMapComponent(() => import('~/components/SpeciesPanel.vue'))

const props = withDefaults(defineProps<MapBaseProps>(), { defaultDataset: 'project-grants' })
const emit = defineEmits<{ mapInit: [map: maplibregl.Map] }>()
const runtime = useAppRuntime()
const nearbyOpen = ref(false)
const capturedRuntimeError = ref('')

const mapContainerRef = ref<HTMLElement | null>(null)
const hexCanvasRef = ref<HTMLCanvasElement | null>(null)

const ctx = useMapBase({
  isGlobe: false,
  props,
  mapContainerRef,
  hexCanvasRef,
  onMapReady: (map) => {
    emit('mapInit', map)
    customLayerCtx.syncNow()
  },
})

const customLayerCtx = useMapCustomLayers(ctx.mapRef)

onErrorCaptured((error, instance, info) => {
  capturedRuntimeError.value = error instanceof Error ? error.message : String(error)
  console.error('[EG Maps] MapView2D child error', { error, info, instance })
  ctx.hasError.value = true
  ctx.errorMessage.value = capturedRuntimeError.value
  ctx.isLoading.value = false
  return false
})

const showDataLoading = ref(false)
const dataStatusText = ref('')

if (props.defaultDataset === 'endangered-species') {
  const { data: speciesIdx, loading: speciesLoading, currentDatasetLabel } = useSpeciesIndex(['iucn', 'icmbio-brazil'])
  let dataPushed = false
  watch(currentDatasetLabel, (v) => {
    if (v && speciesLoading.value) {
      showDataLoading.value = true
      dataStatusText.value = t('globe.preparingData', { dataset: v })
    }
  })
  watch(speciesLoading, (v) => {
    if (!v) {
      if (!dataPushed && speciesIdx.value.length > 0) {
        dataPushed = true
        ctx.speciesIndexData.value = speciesIdx.value
      }
      dataStatusText.value = t('globe.allSpeciesLoaded')
      setTimeout(() => { showDataLoading.value = false }, 2500)
    } else {
      showDataLoading.value = true
      dataStatusText.value = t('globe.preparingData', { dataset: currentDatasetLabel.value || '' })
    }
  })
}

const isLoading = computed(() => ctx.isLoading.value)

const MAPTILER_KEY = useRuntimeConfig().public.maptilerApiKey || ''

useHead({
  // Tiles dominate first paint (multi-second); hint the connection early.
  link: props.defaultDataset === 'endangered-species' || MAPTILER_KEY
    ? [{ rel: 'preconnect', href: 'https://api.maptiler.com' }]
    : [],
})

const {
  t, localeNames, baseURL, isMobile, isEmbed, hideControls, noControl, hideAll,
  embedMode, activateEmbed,
  projectsData, speciesIndexData, visibleProjects, crewsData, crewLocationsData, visibleCrewLocations,
  activeDataset, selectedSpeciesGroups, selectedCrewStatuses, toggleCrewStatus,
  hasError, errorMessage, noWebglSupport, shareCopied, shareMap, exportMapImage, exportVisibleData,
  showHexGrid, showHexCanvas, hexGridMode, geoHexStats, toggleHexGridMode, showFilterPanel, speciesFilterPanelRef,
  showConnections, toggleConnections,
  showSpeciesOverlay, showProjectOverlay, showCrewOverlay,
  speciesData, projectData, crewData, isCrewLocationData,
  popupLocale, availablePopupLocales,
  speciesCloseBtnRef, speciesOverlayRef,
  projectCloseBtnRef, projectOverlayRef,
  crewCloseBtnRef, crewOverlayRef,
  openSpeciesOverlay, closeSpeciesOverlay,
  openProjectOverlay, closeProjectOverlay,
  openCrewOverlay, closeCrewOverlay, openCrewLocationOverlay,
  handleSpeciesSelected,
  handleFilterChange, handleProjectFilterChange,
  handleSearchOpenChange, handleSpeciesGroupSelection, toggleLegendGroup,
  navigateToLocation,
  initMap,
  clusterPanelItems, clusterPanelDataset, clusterPanelOpen, closeClusterPanel,
} = ctx

const crewOverlayLabel = computed(() => {
  const crew = crewData.value
  if (!crew) return t('nav.activeCrews')
  return ('name' in crew ? crew.name : crew.region) || t('nav.activeCrews')
})

function selectClusterItem(item: ClusterResultItem) {
  // Disambiguation choice → open its details popup (navigating alone would be
  // a no-op for stacked markers sharing one coordinate).
  const loc = crewLocationsData.value.find(l => `${l.name}-${l.lat}-${l.lng}` === item.id)
  if (loc) {
    closeClusterPanel()
    openCrewLocationOverlay(loc)
    return
  }
  const region = crewsData.value.find(c => c.id === item.id)
  if (region) {
    closeClusterPanel()
    openCrewOverlay(region)
    return
  }
  const proj = projectsData.value.find(p => p.project_title === item.id)
  if (proj) {
    closeClusterPanel()
    openProjectOverlay(proj)
    return
  }
  const sp = speciesIndexData.value.find(s => s.id === item.id)
  if (sp) {
    closeClusterPanel()
    handleSpeciesSelected(sp)
    return
  }
  navigateToLocation(item.coordinates[1], item.coordinates[0])
}

</script>
