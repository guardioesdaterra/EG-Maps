/**
 * components/observatory/ClaimReportModal.vue
 * @why Modal for reporting an issue with an observatory claim
 * @component ClaimReportModal
 * @emits close: []
 * @deps vue (ref, computed, watch); @/lib/observatory-analysis (buildClaimReportMailtoUrl); @/composables/useFocusTrap (useFocusTrap)
 */
<template>
  <Teleport to="body">
    <div v-if="visible" class="fixed inset-0 flex items-center justify-center p-4 claim-report-backdrop" role="dialog" aria-modal="true" aria-labelledby="claim-report-title" tabindex="-1" @keydown.escape="$emit('close')">
      <div class="absolute inset-0 bg-black/70 backdrop-blur-sm" @click="$emit('close')" />
      <div class="relative w-full max-w-md max-h-[80vh] overflow-y-auto z-10 claim-report-panel" ref="modalRef">
        <div class="p-5">
          <div class="flex items-center justify-between mb-4">
            <h2 id="claim-report-title" class="text-sm font-bold text-[var(--text-primary)] uppercase tracking-wider">{{ t('observatory.claimReport.title') }}</h2>
            <button type="button" class="text-[var(--text-muted)] hover:text-[var(--text-primary)] text-lg leading-none" :aria-label="t('observatory.claimReport.close')" @click="$emit('close')"><Icon name="tabler:x" class="eg-close-icon" aria-hidden="true" /></button>
          </div>

          <div v-if="claim" class="mb-4 p-3 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-color)]">
            <div class="text-[clamp(10px,1.5vw,13px)] text-[var(--text-muted)] uppercase tracking-wider font-bold mb-1">{{ t('observatory.claimReport.claimInfo') }}</div>
            <div class="text-xs text-[var(--text-primary)] font-semibold">{{ claim.n || 'Unknown' }}</div>
            <div class="text-[clamp(10px,1.5vw,13px)] text-[var(--text-muted)] mt-0.5">Processo: {{ claim.p || '—' }} · UF: {{ claim.u || '—' }}</div>
            <div v-if="claim.score != null || claim.flags?.length" class="flex items-center gap-1.5 flex-wrap mt-2">
              <span v-if="claim.score != null" class="text-[clamp(9px,1.4vw,12px)] font-extrabold px-1.5 py-0.5 rounded bg-red-500/15 text-red-400 font-mono">{{ claim.score }}</span>
              <span v-for="flag in (claim.flags ?? []).slice(0, 4)" :key="flag" class="text-[clamp(8px,1.3vw,11px)] font-bold px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-300">{{ flag }}</span>
            </div>
          </div>

          <div class="space-y-3">
            <div>
              <label class="block text-[clamp(10px,1.5vw,13px)] text-[var(--text-muted)] uppercase tracking-wider font-bold mb-1">{{ t('observatory.claimReport.reportType') }}</label>
              <select v-model="reportType" class="w-full px-3 py-2 text-xs bg-[var(--bg-tertiary)] border border-[var(--border-color)] rounded-lg text-[var(--text-primary)] outline-none focus:border-red-500/50">
                <option value="new_activity">{{ t('observatory.claimReport.types.newActivity') }}</option>
                <option value="pollution">{{ t('observatory.claimReport.types.pollution') }}</option>
                <option value="conflict">{{ t('observatory.claimReport.types.conflict') }}</option>
                <option value="correction">{{ t('observatory.claimReport.types.correction') }}</option>
                <option value="field_report">{{ t('observatory.claimReport.types.fieldReport') }}</option>
              </select>
            </div>

            <div>
              <label class="block text-[clamp(10px,1.5vw,13px)] text-[var(--text-muted)] uppercase tracking-wider font-bold mb-1">{{ t('observatory.claimReport.description') }}</label>
              <textarea
v-model="description" rows="4" maxlength="500"
                class="w-full px-3 py-2 text-xs bg-[var(--bg-tertiary)] border border-[var(--border-color)] rounded-lg text-[var(--text-primary)] outline-none focus:border-red-500/50 resize-none"
                :placeholder="t('observatory.claimReport.descriptionPlaceholder')" />
              <div class="text-[clamp(9px,1.4vw,12px)] text-[var(--text-muted)] mt-0.5 text-right">{{ description.length }}/500</div>
            </div>

            <div>
              <label class="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" v-model="includeLocation" class="rounded" />
                <span class="text-[clamp(10px,1.5vw,13px)] text-[var(--text-secondary)]">{{ t('observatory.claimReport.includeLocation') }}</span>
              </label>
              <div v-if="includeLocation && !geoLocation" class="text-[clamp(9px,1.4vw,12px)] text-[var(--text-muted)] mt-1">
                {{ t('observatory.claimReport.geoPending') }}
              </div>
              <div v-if="geoLocation" class="text-[clamp(9px,1.4vw,12px)] text-[var(--text-muted)] mt-1 font-mono">
                {{ geoLocation.lat.toFixed(5) }}, {{ geoLocation.lng.toFixed(5) }}
              </div>
            </div>

            <div>
              <label class="block text-[clamp(10px,1.5vw,13px)] text-[var(--text-muted)] uppercase tracking-wider font-bold mb-1">{{ t('observatory.claimReport.contactOptional') }}</label>
              <input
v-model="contact" type="text"
                class="w-full px-3 py-2 text-xs bg-[var(--bg-tertiary)] border border-[var(--border-color)] rounded-lg text-[var(--text-primary)] outline-none focus:border-red-500/50"
                :placeholder="t('observatory.claimReport.contactPlaceholder')" />
            </div>
          </div>

          <div class="flex gap-2 mt-5">
            <button
type="button"
              class="flex-1 px-3 py-2 text-[clamp(10px,1.5vw,13px)] font-bold rounded-lg border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--text-muted)] transition-colors"
              @click="$emit('close')">
              {{ t('observatory.claimReport.cancel') }}
            </button>
            <button
type="button"
              class="flex-1 px-3 py-2 text-[clamp(10px,1.5vw,13px)] font-bold rounded-lg border transition-colors"
              :class="canSubmit
                ? 'border-red-500/40 bg-red-500/15 text-red-400 hover:bg-red-500/25'
                : 'border-[var(--border-color)] bg-[var(--bg-secondary)] text-[var(--text-muted)] cursor-not-allowed'"
              :disabled="!canSubmit"
              @click="submitReport">
              {{ t('observatory.claimReport.submit') }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">

import { ref, computed, watch } from 'vue'
import { buildClaimReportMailtoUrl } from '@/lib/observatory-analysis'
import { useFocusTrap } from '@/composables/useFocusTrap'

const props = defineProps<{
  visible: boolean
  claim?: {
    p?: string
    n?: string
    u?: string
    s?: string
    la?: number
    lo?: number
    score?: number
    flags?: string[]
  } | null
}>()

const emit = defineEmits<{
  close: []
}>()

const { t } = useI18n()

const modalRef = ref<HTMLElement | null>(null)
const isActive = computed(() => props.visible)
useFocusTrap(modalRef, { active: isActive })

const reportType = ref('new_activity')
const description = ref('')
const includeLocation = ref(false)
const contact = ref('')
const geoLocation = ref<{ lat: number; lng: number } | null>(null)

const canSubmit = computed(() => description.value.trim().length >= 10)

watch(includeLocation, (val) => {
  if (val && !geoLocation.value && navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(
      (pos) => { geoLocation.value = { lat: pos.coords.latitude, lng: pos.coords.longitude } },
      () => { geoLocation.value = null },
    )
  }
})

function submitReport() {
  if (!canSubmit.value || !props.claim) return
  const url = buildClaimReportMailtoUrl({
    processo: props.claim.p,
    nome: props.claim.n,
    lat: geoLocation.value?.lat ?? props.claim.la,
    lng: geoLocation.value?.lng ?? props.claim.lo,
    uf: props.claim.u,
    subs: props.claim.s,
  })
  window.open(url, '_blank')
  emit('close')
}

</script>

<style scoped>
.claim-report-backdrop { z-index: var(--obs-z-modal-backdrop); }
.claim-report-panel {
  background: var(--obs-panel-bg-dark);
  backdrop-filter: blur(20px) saturate(1.3);
  border: 1px solid var(--obs-panel-border);
  border-radius: 14px;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.6), inset 0 1px 0 rgba(255, 255, 255, 0.04);
}
</style>
