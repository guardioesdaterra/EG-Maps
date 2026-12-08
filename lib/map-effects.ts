/**
 * lib/map-effects.ts
 * @why Visual map effects — particle systems, glow effects, animated connection lines
 * @functions buildMapConnectionFeatures, syncMapConnectionLayers, removeMapConnectionLayers, createMapParticleSystem
 * @interfaces ConnectionProperties, MapParticleSystem, ParticleQualityConfig
 * @types DatasetKey, MapConnectionFeature
 * @deps ./colors (getProjectMapColor); ./map-utils (MAP_GROUP_COLORS, generateCurvedPath, isValidCoordinate)
 * @connections composables/useMapConnections.ts
 */
import type { Map as MapLibreMap } from 'maplibre-gl'
import type { Feature, LineString } from 'geojson'
import type { ProjectData, Species } from './types'
import { getProjectMapColor } from './colors'
import { MAP_GROUP_COLORS, generateCurvedPath, isValidCoordinate } from './map-utils'
import { watchVisibility } from './visibility-pause'

type SpeciesLike = { id: string; lat: number; lng: number; commonName: string; taxonomicGroup: string }

export type DatasetKey = 'project-grants' | 'endangered-species' | 'active-crews' | 'vulcan-observatory'

export interface ConnectionProperties {
  color: string
  opacity: number
  weight: number
  dataset: DatasetKey
  group?: string
}

export type MapConnectionFeature = Feature<LineString, ConnectionProperties>

const CONNECTION_SOURCE_ID = 'connections-source'
const CONNECTION_GLOW_LAYER_ID = 'connections-glow-layer'
const CONNECTION_LAYER_ID = 'connections-layer'

interface BuildConnectionOptions {
  dataset: DatasetKey
  projects?: ProjectData[]
  species?: SpeciesLike[]
  crewLocations?: { name: string; country: string; city: string; state: string; region: string; status: 'active' | 'inactive'; lat: number; lng: number }[]
  isMobile: boolean
}

/* ── High-performance connection builder ─────────────────────────────
 * O(n) single-pass grouping with deterministic pairing.
 * Only maxConnections features are ever materialized.
 */
const MAX_SAMPLE_PROJECTS = 150
const MAX_SAMPLE_SPECIES = 300
const MAX_SAMPLE_CREW_PER_REGION = 40

/** Deterministic stride sample — bounded working set preserving spread. */
function strideSample<T>(arr: T[], max: number): T[] {
  if (arr.length <= max) return arr
  const step = arr.length / max
  const out = new Array<T>(max)
  for (let i = 0; i < max; i++) out[i] = arr[Math.floor(i * step)] as T
  return out
}

/**
 * Round-robin pairing across groups: take one consecutive pair per group
 * per round until the budget is spent. Guarantees distinct edges without
 * any bookkeeping — pair (2k, 2k+1) can never repeat inside a group.
 */
function pairRoundRobin(
  groups: Map<string, number[]>,
  budget: number,
  make: (a: number, b: number, groupSize: number) => void,
): void {
  if (budget <= 0 || groups.size === 0) return
  const lists = [...groups.values()].sort((x, y) => y.length - x.length)
  const cursors = new Array<number>(lists.length).fill(0)
  let made = 0
  let progress = true
  while (made < budget && progress) {
    progress = false
    for (let g = 0; g < lists.length && made < budget; g++) {
      const list = lists[g] as number[]
      const c = cursors[g] as number
      if (c + 1 < list.length) {
        make(list[c] as number, list[c + 1] as number, list.length)
        cursors[g] = c + 2
        made++
        progress = true
      }
    }
  }
}

export function buildMapConnectionFeatures({
  dataset,
  projects = [],
  species = [],
  crewLocations = [],
  isMobile,
}: BuildConnectionOptions): MapConnectionFeature[] {
  switch (dataset) {
    case 'project-grants':
      return buildProjectConnectionFeatures(projects, isMobile)
    case 'endangered-species':
      return buildSpeciesConnectionFeatures(species, isMobile)
    case 'active-crews':
      return buildCrewConnectionFeatures(crewLocations, isMobile)
    default:
      return []
  }
}

function buildProjectConnectionFeatures(projects: ProjectData[], isMobile: boolean): MapConnectionFeature[] {
  const maxConnections = isMobile ? 3 : 7
  if (!projects.length || maxConnections <= 0) return []

  const pool = projects.length > MAX_SAMPLE_PROJECTS ? strideSample(projects, MAX_SAMPLE_PROJECTS) : projects
  const sampled: ProjectData[] = []
  for (let i = 0; i < pool.length; i++) {
    const p = pool[i] as ProjectData
    if (isValidCoordinate(p.latitude, p.longitude)) sampled.push(p)
  }
  if (sampled.length < 2) return []

  const colors = new Array<string>(sampled.length)
  const byColor = new Map<string, number[]>()
  for (let i = 0; i < sampled.length; i++) {
    const p = sampled[i] as ProjectData
    const c = getProjectMapColor(p.direct_beneficiaries, p.indirect_beneficiaries)
    colors[i] = c
    let list = byColor.get(c)
    if (!list) { list = []; byColor.set(c, list) }
    list.push(i)
  }

  const features: MapConnectionFeature[] = []
  pairRoundRobin(byColor, maxConnections, (a, b) => {
    const from = sampled[a] as ProjectData
    const to = sampled[b] as ProjectData
    features.push(createConnectionFeature({
      from: [from.longitude, from.latitude],
      to: [to.longitude, to.latitude],
      color: colors[a] as string,
      opacity: 0.2,
      weight: 1.55,
      dataset: 'project-grants',
    }))
  })

  return features
}

function buildSpeciesConnectionFeatures(species: SpeciesLike[], isMobile: boolean): MapConnectionFeature[] {
  const maxConnections = isMobile ? 5 : 10
  if (!species.length || maxConnections <= 0) return []

  const pool = species.length > MAX_SAMPLE_SPECIES ? strideSample(species, MAX_SAMPLE_SPECIES) : species
  const sampled: SpeciesLike[] = []
  for (let i = 0; i < pool.length; i++) {
    const s = pool[i] as SpeciesLike
    if (isValidCoordinate(s.lat, s.lng)) sampled.push(s)
  }
  if (sampled.length < 2) return []

  const byGroup = new Map<string, number[]>()
  for (let i = 0; i < sampled.length; i++) {
    const group = (sampled[i] as SpeciesLike).taxonomicGroup
    let list = byGroup.get(group)
    if (!list) { list = []; byGroup.set(group, list) }
    list.push(i)
  }

  const features: MapConnectionFeature[] = []
  pairRoundRobin(byGroup, maxConnections, (a, b) => {
    const source = sampled[a] as SpeciesLike
    const target = sampled[b] as SpeciesLike
    const group = source.taxonomicGroup
    features.push(createConnectionFeature({
      from: [source.lng, source.lat],
      to: [target.lng, target.lat],
      color: MAP_GROUP_COLORS[group] ?? '#e74c3c',
      opacity: 0.2,
      weight: 1.55,
      dataset: 'endangered-species',
      group,
    }))
  })

  return features
}

type CrewLocationLike = { name: string; country: string; city: string; state: string; region: string; status: 'active' | 'inactive'; lat: number; lng: number }

const CREW_REGION_COLORS: Record<string, string> = {
  'Africa': '#22c55e',
  'North America': '#3b82f6',
  'South America': '#a855f7',
  'Europe': '#ec4899',
  'East Asia': '#f59e0b',
  'South Asia': '#06b6d4',
}

function buildCrewConnectionFeatures(locations: CrewLocationLike[], isMobile: boolean): MapConnectionFeature[] {
  if (locations.length < 2) return []

  const byRegion = new Map<string, CrewLocationLike[]>()
  for (let i = 0; i < locations.length; i++) {
    const loc = locations[i] as CrewLocationLike
    if (loc.status !== 'active' || !isValidCoordinate(loc.lat, loc.lng)) continue
    const region = loc.region || 'Other'
    let list = byRegion.get(region)
    if (!list) { list = []; byRegion.set(region, list) }
    list.push(loc)
  }
  if (byRegion.size === 0) return []

  const features: MapConnectionFeature[] = []
  const perRegionMax = isMobile ? 2 : 4

  for (const [region, regionLocs] of byRegion) {
    const color = CREW_REGION_COLORS[region] ?? '#22c55e'
    const pool = regionLocs.length > MAX_SAMPLE_CREW_PER_REGION
      ? strideSample(regionLocs, MAX_SAMPLE_CREW_PER_REGION)
      : regionLocs
    const pairs = Math.min(perRegionMax, Math.floor(pool.length / 2))
    for (let k = 0; k < pairs; k++) {
      const source = pool[k * 2] as CrewLocationLike
      const target = pool[k * 2 + 1] as CrewLocationLike
      features.push(createConnectionFeature({
        from: [source.lng, source.lat],
        to: [target.lng, target.lat],
        color,
        opacity: 0.15,
        weight: 1.0,
        dataset: 'active-crews',
        group: region,
      }))
    }
  }

  return features
}

function createConnectionFeature({
  from,
  to,
  color,
  opacity,
  weight,
  dataset,
  group,
}: {
  from: [number, number]
  to: [number, number]
  color: string
  opacity: number
  weight: number
  dataset: DatasetKey
  group?: string
}): MapConnectionFeature {
  return {
    type: 'Feature',
    properties: {
      color,
      opacity,
      weight,
      dataset,
      ...(group ? { group } : {}),
    },
    geometry: {
      type: 'LineString',
      coordinates: [
        from,
        generateCurvedPath(from, to),
        to,
      ],
    },
  }
}

export function syncMapConnectionLayers(
  map: MapLibreMap,
  features: MapConnectionFeature[],
  qualityBlur?: number,
) {
  if (features.length === 0) {
    removeMapConnectionLayers(map)
    return
  }
  if (!map.isStyleLoaded()) return

  const glowBlur = qualityBlur ?? 5.6

  const existing = map.getSource(CONNECTION_SOURCE_ID) as { setData?: (data: unknown) => void } | undefined
  if (existing && typeof existing.setData === 'function' && map.getLayer(CONNECTION_GLOW_LAYER_ID)) {
    try {
      existing.setData({ type: 'FeatureCollection', features })
      try {
        map.setPaintProperty(CONNECTION_GLOW_LAYER_ID, 'line-blur', [
          'interpolate', ['linear'], ['zoom'],
          5, glowBlur * 0.5,
          12, glowBlur,
        ])
      } catch { /* ignore */ }
      return
    } catch { /* fall through to full rebuild */ }
  }

  removeMapConnectionLayers(map)

  map.addSource(CONNECTION_SOURCE_ID, {
    type: 'geojson',
    data: { type: 'FeatureCollection', features },
  })

  map.addLayer({
    id: CONNECTION_GLOW_LAYER_ID,
    type: 'line',
    source: CONNECTION_SOURCE_ID,
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': ['get', 'color'],
      'line-width': ['interpolate', ['linear'], ['zoom'],
        5, ['*', ['*', ['get', 'weight'], 4], 0.7],
        12, ['*', ['*', ['get', 'weight'], 4], 1.4],
      ],
      'line-opacity': ['*', ['get', 'opacity'], 0.55],
      'line-blur': ['interpolate', ['linear'], ['zoom'],
        5, glowBlur * 0.5,
        12, glowBlur,
      ],
    },
  })

  map.addLayer({
    id: CONNECTION_LAYER_ID,
    type: 'line',
    source: CONNECTION_SOURCE_ID,
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': ['get', 'color'],
      'line-width': ['interpolate', ['linear'], ['zoom'],
        5, ['*', ['get', 'weight'], 0.7],
        12, ['*', ['get', 'weight'], 1.4],
      ],
      'line-opacity': ['get', 'opacity'],
      'line-dasharray': [0.75, 2.5],
    },
  })
}

export function removeMapConnectionLayers(map: MapLibreMap) {
  if (map.getLayer(CONNECTION_GLOW_LAYER_ID)) map.removeLayer(CONNECTION_GLOW_LAYER_ID)
  if (map.getLayer(CONNECTION_LAYER_ID)) map.removeLayer(CONNECTION_LAYER_ID)
  if (map.getSource(CONNECTION_SOURCE_ID)) map.removeSource(CONNECTION_SOURCE_ID)
}

/* ── Optimized Particle System ──────────────────────────────────────
 * Key optimizations:
 * 1. Object pooling for particles (zero GC pressure)
 * 2. Per-particle ring-buffer trails (no shared trail pool / no (0,0) zeros)
 * 3. Offscreen culling before projection (saves map.project calls)
 * 4. Instance-local pools — safe across concurrent map instances
 */

const PARTICLE_POOL_SIZE = 256
/** Max trail samples per particle — covers quality configs (up to 7). */
const MAX_TRAIL_LEN = 8

interface PooledParticle {
  fromX: number; fromY: number
  controlX: number; controlY: number
  toX: number; toY: number
  progress: number
  speed: number
  size: number
  color: string
  /** Requested trail length for this particle (0..MAX_TRAIL_LEN). */
  trailLen: number
  /** How many trail samples have been written so far. */
  trailFilled: number
  /** Ring-buffer write cursor — next slot to write. */
  trailHead: number
  /** Screen-space trail history (ring buffer of length MAX_TRAIL_LEN). */
  trailX: Float64Array
  trailY: Float64Array
  active: boolean
}

function createParticle(): PooledParticle {
  return {
    fromX: 0, fromY: 0,
    controlX: 0, controlY: 0,
    toX: 0, toY: 0,
    progress: 0, speed: 0, size: 0, color: '#fff',
    trailLen: 0, trailFilled: 0, trailHead: 0,
    trailX: new Float64Array(MAX_TRAIL_LEN),
    trailY: new Float64Array(MAX_TRAIL_LEN),
    active: false,
  }
}

interface ParticleSystemOptions {
  map: MapLibreMap
  container: HTMLElement
  getFeatures: () => MapConnectionFeature[]
  isMobile: () => boolean
  zIndex?: number
}

export interface MapParticleSystem {
  start: () => void
  stop: () => void
  updateQuality: (config: ParticleQualityConfig) => void
}

export interface ParticleQualityConfig {
  particleMaxCount?: number
  particleFps?: number
  particleTrailLength?: number
  particleShadowBlur?: number
  particleSpawnRate?: number
}

export function createMapParticleSystem({
  map,
  container,
  getFeatures,
  isMobile,
  zIndex = 2,
  quality: initialQuality,
}: ParticleSystemOptions & { quality?: ParticleQualityConfig }): MapParticleSystem {
  let particleCanvas: HTMLCanvasElement | null = null
  let particleAnimationFrame: number | null = null
  let cancelled = false
  // Paused when the map is scrolled out of view or the tab hidden (embed
  // iframes off-screen included); the loop resumes on visibility without a
  // dt jump. Distinct from `cancelled`, which is the external stop().
  let pausedByVisibility = false
  let stopVisibilityWatch: (() => void) | null = null

  let quality = { ...initialQuality }

  /* Instance-local pool — never shared across map instances. */
  const particlePool: PooledParticle[] = []
  for (let i = 0; i < PARTICLE_POOL_SIZE; i++) particlePool.push(createParticle())
  let particleCount = 0

  function acquireParticle(): PooledParticle | null {
    if (particleCount >= PARTICLE_POOL_SIZE) return null
    const p = particlePool[particleCount++] as PooledParticle
    p.active = true
    p.trailFilled = 0
    p.trailHead = 0
    p.trailLen = 0
    return p
  }

  function releaseParticle(index: number) {
    if (index < 0 || index >= particleCount) return
    const last = particlePool[--particleCount] as PooledParticle
    if (index !== particleCount) {
      // Swap (not overwrite) so the released object stays in the pool and no object is aliased.
      particlePool[particleCount] = particlePool[index] as PooledParticle
      particlePool[index] = last
    }
  }

  function stop() {
    cancelled = true
    pausedByVisibility = false
    if (stopVisibilityWatch) { stopVisibilityWatch(); stopVisibilityWatch = null }
    if (particleAnimationFrame) { cancelAnimationFrame(particleAnimationFrame); particleAnimationFrame = null }
    particleCount = 0
    if (particleCanvas?.parentNode) particleCanvas.parentNode.removeChild(particleCanvas)
    particleCanvas = null
  }

  function updateQuality(config: ParticleQualityConfig) {
    quality = { ...quality, ...config }
  }

  function initParticleFromFeature(p: PooledParticle, feature: MapConnectionFeature, mobile: boolean, trailLen: number) {
    const coords = feature.geometry.coordinates as [number, number][]
    if (!coords || coords.length < 3) return false
    const [from, control, to] = coords
    // Validate all coordinates are finite numbers
    if (!from || !control || !to) return false
    if (!Number.isFinite(from[0]) || !Number.isFinite(from[1]) ||
        !Number.isFinite(control[0]) || !Number.isFinite(control[1]) ||
        !Number.isFinite(to[0]) || !Number.isFinite(to[1])) return false

    p.fromX = from[0]; p.fromY = from[1]
    p.controlX = control[0]; p.controlY = control[1]
    p.toX = to[0]; p.toY = to[1]
    p.progress = 0
    // Speed is progress per SECOND (time-based, independent of frame rate).
    // A particle crosses its whole connection in about 5-9 s (4-7 s on mobile).
    const lifeSeconds = mobile ? 4 + Math.random() * 3 : 5 + Math.random() * 4
    p.speed = 1 / lifeSeconds
    p.size = mobile ? 1.6 : 1.5 + Math.random() * 1.2
    p.color = feature.properties?.color || '#ffffff'
    p.trailLen = Math.max(0, Math.min(MAX_TRAIL_LEN, trailLen))
    p.trailFilled = 0
    p.trailHead = 0
    return true
  }

  /* Spawn pools are cached per features array (identity) so spawning never
   * re-filters thousands of features per frame. */
  let poolSource: MapConnectionFeature[] | null = null
  let speciesPool: MapConnectionFeature[] = []
  let otherPool: MapConnectionFeature[] = []
  let speciesByGroup: MapConnectionFeature[][] = []
  /** Features with an endpoint near the current viewport, refreshed on a timer. */
  let visibleCache: MapConnectionFeature[] = []
  let visibleSet = new Set<MapConnectionFeature>()
  let visibleCacheAt = -Infinity

  function rebuildPools(features: MapConnectionFeature[]) {
    poolSource = features
    speciesPool = []
    otherPool = []
    const groups = new Map<string, MapConnectionFeature[]>()
    for (const f of features) {
      if (f.properties?.dataset === 'endangered-species') {
        speciesPool.push(f)
        const g = String(f.properties?.group ?? '')
        const list = groups.get(g)
        if (list) list.push(f); else groups.set(g, [f])
      } else {
        otherPool.push(f)
      }
    }
    speciesByGroup = [...groups.values()]
    visibleCacheAt = -Infinity
  }

  function refreshVisible(now: number, features: MapConnectionFeature[]) {
    if (now - visibleCacheAt < 400) return
    visibleCacheAt = now
    let west = -180, east = 180, south = -90, north = 90
    try {
      const b = map.getBounds()
      const padX = (b.getEast() - b.getWest()) * 0.15
      const padY = (b.getNorth() - b.getSouth()) * 0.15
      west = b.getWest() - padX; east = b.getEast() + padX
      south = b.getSouth() - padY; north = b.getNorth() + padY
    } catch { /* fall back to the whole world */ }
    const wraps = east - west >= 360
    const inView = (c: number[]) => {
      const lat = c[1] as number
      if (lat < south || lat > north) return false
      return wraps || ((c[0] as number) >= west && (c[0] as number) <= east)
    }
    const out: MapConnectionFeature[] = []
    for (const f of features) {
      const c = f.geometry.coordinates as number[][]
      if (c.length >= 3 && (inView(c[0] as number[]) || inView(c[2] as number[]) || inView(c[1] as number[]))) out.push(f)
    }
    visibleCache = out
    visibleSet = new Set(out)
  }

  function pickFeature(now: number): MapConnectionFeature | null {
    const features = getFeatures()
    if (!features.length) return null
    if (features !== poolSource) rebuildPools(features)
    refreshVisible(now, features)
    // Prefer connections the user can actually see; fall back to any.
    const source = visibleCache.length ? visibleCache : features
    // Species connections keep their group-balanced pick, but never starve the other datasets.
    if (speciesByGroup.length && Math.random() < 0.5) {
      const group = speciesByGroup[Math.floor(Math.random() * speciesByGroup.length)] as MapConnectionFeature[]
      const f = group[Math.floor(Math.random() * group.length)]
      if (f && (!visibleCache.length || visibleSet.has(f) || Math.random() < 0.25)) return f
    }
    return source[Math.floor(Math.random() * source.length)] ?? null
  }

  function spawnParticle(now: number, startProgress = 0) {
    const mobile = isMobile()
    const maxParticles = quality.particleMaxCount ?? (mobile ? 45 : 90)
    if (maxParticles <= 0 || particleCount >= maxParticles) return
    const feature = pickFeature(now)
    if (!feature) return
    const trailLen = quality.particleTrailLength ?? (mobile ? 4 : 7)
    const p = acquireParticle()
    if (!p) return
    if (!initParticleFromFeature(p, feature, mobile, trailLen)) {
      releaseParticle(particleCount - 1)
      return
    }
    p.progress = startProgress
  }

  function start() {
    if (!getFeatures().length) return

    stop()
    cancelled = false
    particleCount = 0
    poolSource = null

    const computedPosition = window.getComputedStyle(container).position
    if (computedPosition === 'static') container.style.position = 'relative'

    const rect = container.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return

    particleCanvas = document.createElement('canvas')
    particleCanvas.className = 'map-particle-canvas'
    particleCanvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;will-change:transform'
    particleCanvas.style.zIndex = String(zIndex)
    container.appendChild(particleCanvas)

    const ctx = particleCanvas.getContext('2d', { alpha: true, desynchronized: true })
    if (!ctx) return

    let lastFrame = 0
    const mobile = isMobile()
    const targetFps = quality.particleFps ?? (mobile ? 24 : 36)
    const frameInterval = 1000 / targetFps

    let lastRectW = 0; let lastRectH = 0; let lastDpr = 1

    const resizeCanvas = () => {
      if (!particleCanvas) return
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const rect = container.getBoundingClientRect()
      const w = Math.max(1, Math.floor(rect.width * dpr))
      const h = Math.max(1, Math.floor(rect.height * dpr))
      lastRectW = rect.width; lastRectH = rect.height; lastDpr = dpr
      if (particleCanvas.width === w && particleCanvas.height === h) return
      particleCanvas.width = w
      particleCanvas.height = h
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    resizeCanvas()

    // Warm start: fill part of the pool at random progress so the map is not empty for the first seconds.
    {
      const warm = Math.floor((quality.particleMaxCount ?? (mobile ? 45 : 90)) * 0.6)
      const t0 = typeof performance !== 'undefined' ? performance.now() : 0
      for (let i = 0; i < warm; i++) spawnParticle(t0, Math.random() * 0.7)
    }

    let spawnDebt = 0
    let prevTs = 0

    const animate = (timestamp: number) => {
      if (cancelled || pausedByVisibility || !particleCanvas) return
      particleAnimationFrame = requestAnimationFrame(animate)
      if (timestamp - lastFrame < frameInterval) return
      const dt = prevTs ? Math.min(0.1, (timestamp - prevTs) / 1000) : frameInterval / 1000
      prevTs = timestamp
      lastFrame = timestamp

      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      if (dpr !== lastDpr) resizeCanvas()

      ctx.clearRect(0, 0, lastRectW, lastRectH)

      // Time-based spawning: spawnRate is the fraction of ~30 spawn slots per second that fire.
      const spawnRate = quality.particleSpawnRate ?? (mobile ? 0.32 : 0.45)
      if (spawnRate > 0) {
        spawnDebt += spawnRate * 30 * dt
        while (spawnDebt >= 1) { spawnDebt -= 1; spawnParticle(timestamp) }
      }

      const shadowBlur = quality.particleShadowBlur ?? (mobile ? 3 : 6)
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'

      // Process particles in reverse for efficient removal
      for (let i = particleCount - 1; i >= 0; i--) {
        const particle = particlePool[i] as PooledParticle
        particle.progress += particle.speed * dt
        if (particle.progress >= 1) {
          releaseParticle(i)
          continue
        }

        // Bezier evaluation (inlined for performance)
        const t = particle.progress
        const oneMinusT = 1 - t
        const oneMinusT2 = oneMinusT * oneMinusT
        const twoT = 2 * oneMinusT * t
        const t2 = t * t

        const lng = oneMinusT2 * particle.fromX + twoT * particle.controlX + t2 * particle.toX
        const lat = oneMinusT2 * particle.fromY + twoT * particle.controlY + t2 * particle.toY

        let point
        try {
          point = map.project([lng, lat])
        } catch {
          continue
        }

        // Skip invalid projections (e.g., [0,0] when map container has no size)
        if (!point || !isFinite(point.x) || !isFinite(point.y)) continue

        const visible = point.x > -40 && point.x < lastRectW + 40 && point.y > -40 && point.y < lastRectH + 40
        if (!visible) continue

        // Push head into the per-particle ring buffer (only filled slots are drawn)
        if (particle.trailLen > 0) {
          particle.trailX[particle.trailHead] = point.x
          particle.trailY[particle.trailHead] = point.y
          particle.trailHead = (particle.trailHead + 1) % particle.trailLen
          if (particle.trailFilled < particle.trailLen) particle.trailFilled++
        }

        // Fade in over the first 10% and out over the last 20% of the path
        const fade = particle.progress > 0.8
          ? 1 - (particle.progress - 0.8) / 0.2
          : particle.progress < 0.1 ? particle.progress / 0.1 : 1

        // Trail (no shadow: shadowBlur per stroke was the most expensive canvas call)
        const filled = particle.trailFilled
        ctx.shadowBlur = 0
        if (filled > 1) {
          ctx.globalAlpha = 0.75 * fade
          ctx.strokeStyle = particle.color
          ctx.lineWidth = particle.size * 0.75
          ctx.beginPath()
          const len = particle.trailLen
          const startIdx = ((particle.trailHead - filled) % len + len) % len
          ctx.moveTo(particle.trailX[startIdx] as number, particle.trailY[startIdx] as number)
          for (let j = 1; j < filled; j++) {
            const idx = (startIdx + j) % len
            ctx.lineTo(particle.trailX[idx] as number, particle.trailY[idx] as number)
          }
          ctx.stroke()
        }

        // Head with a glow (the only shadowed draw call)
        ctx.globalAlpha = 0.95 * fade
        ctx.fillStyle = particle.color
        if (shadowBlur > 0) {
          ctx.shadowColor = particle.color
          ctx.shadowBlur = shadowBlur
        }
        ctx.beginPath()
        ctx.arc(point.x, point.y, particle.size, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.shadowBlur = 0
      ctx.globalAlpha = 1
    }

    // Pause the loop while the map cannot be seen (tab hidden or the
    // container scrolled out of the viewport, incl. off-screen embed
    // iframes). Resume restarts the clock so particles do not lurch.
    stopVisibilityWatch = watchVisibility(container, (visible) => {
      if (cancelled) return
      if (!visible) {
        pausedByVisibility = true
        if (particleAnimationFrame) { cancelAnimationFrame(particleAnimationFrame); particleAnimationFrame = null }
      } else if (pausedByVisibility) {
        pausedByVisibility = false
        if (!particleAnimationFrame && particleCanvas) {
          prevTs = 0
          lastFrame = 0
          particleAnimationFrame = requestAnimationFrame(animate)
        }
      }
    })

    particleAnimationFrame = requestAnimationFrame(animate)
  }

  return { start, stop, updateQuality }
}

function getBezierPoint(from: [number, number], control: [number, number], to: [number, number], t: number): [number, number] {
  const oneMinusT = 1 - t
  return [
    oneMinusT * oneMinusT * from[0] + 2 * oneMinusT * t * control[0] + t * t * to[0],
    oneMinusT * oneMinusT * from[1] + 2 * oneMinusT * t * control[1] + t * t * to[1],
  ]
}