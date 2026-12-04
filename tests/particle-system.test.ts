// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { createMapParticleSystem, type MapConnectionFeature } from '../lib/map-effects'

function feature(i: number, dataset: string, group = 'g'): MapConnectionFeature {
  const x = (i * 7) % 300 - 150
  const y = (i * 13) % 120 - 60
  return {
    type: 'Feature',
    properties: { dataset, group, color: '#0f0' } as never,
    geometry: { type: 'LineString', coordinates: [[x, y], [x + 5, y + 8], [x + 10, y]] },
  }
}

/** Runs the particle system on fake rAF/clock; returns what was drawn. */
function simulate(features: MapConnectionFeature[], seconds: number, fps = 60, quality: Record<string, number> = {}) {
  const xs: number[] = []
  let now = 0
  let cb: FrameRequestCallback | null = null
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => { cb = f; return 1 })
  vi.stubGlobal('cancelAnimationFrame', () => { cb = null })
  let heads = 0
  let maxHeads = 0
  let frameHeads = 0
  const ctx: Record<string, unknown> = new Proxy({}, {
    get: (_t, k) => {
      if (k === 'arc') return (x: number) => { heads++; frameHeads++; xs.push(x) }
      if (k === 'clearRect') return () => { maxHeads = Math.max(maxHeads, frameHeads); frameHeads = 0 }
      return () => {}
    },
    set: () => true,
  })
  const canvas = { style: {} as Record<string, string>, width: 0, height: 0, className: '', parentNode: null as unknown, getContext: () => ctx }
  const container = {
    style: {} as Record<string, string>,
    getBoundingClientRect: () => ({ width: 800, height: 600 }),
    appendChild: (c: unknown) => { (c as { parentNode: unknown }).parentNode = container },
    removeChild: () => {},
  }
  vi.stubGlobal('document', { createElement: () => canvas })
  vi.stubGlobal('window', { getComputedStyle: () => ({ position: 'relative' }), devicePixelRatio: 1 })
  const map = {
    project: ([lng, lat]: [number, number]) => ({ x: (lng + 180) / 360 * 800, y: (1 - (lat + 90) / 180) * 600 }),
    getBounds: () => ({ getWest: () => -180, getEast: () => 180, getSouth: () => -90, getNorth: () => 90 }),
  }
  const sys = createMapParticleSystem({
    map: map as never, container: container as never, getFeatures: () => features, isMobile: () => false,
    quality: { particleMaxCount: 75, particleFps: 36, particleTrailLength: 6, particleShadowBlur: 4, particleSpawnRate: 0.45, ...quality },
  })
  const t0 = performance.now()
  sys.start()
  const step = 1000 / fps
  for (let t = 0; t < seconds * 1000; t += step) { now += step; const f = cb as FrameRequestCallback | null; if (!f) break; f(now) }
  const cpuMs = performance.now() - t0
  sys.stop()
  vi.unstubAllGlobals()
  return { heads, maxHeads, cpuMs, xs }
}

describe('particle system', () => {
  it('shows particles quickly and keeps them moving at a visible pace', () => {
    const features = Array.from({ length: 400 }, (_, i) => feature(i, 'crews'))
    const r = simulate(features, 3)
    console.log('[particles] 3s sim, crews only:', JSON.stringify({ ...r, xs: undefined }))
    expect(r.maxHeads).toBeGreaterThan(20)
  })

  it('still spawns non-species connections when species connections exist', () => {
    const features = [
      ...Array.from({ length: 400 }, (_, i) => feature(i, 'crews')),
      ...Array.from({ length: 20 }, (_, i) => feature(1000 + i, 'endangered-species', 'birds')),
    ]
    const r = simulate(features, 3)
    console.log('[particles] 3s sim, mixed:', JSON.stringify({ ...r, xs: undefined }))
    expect(r.maxHeads).toBeGreaterThan(20)
  })

  it('spawn cost stays low with thousands of species features', () => {
    const features = Array.from({ length: 6000 }, (_, i) => feature(i, 'endangered-species', 'g' + (i % 12)))
    const r = simulate(features, 10)
    console.log('[particles] 10s sim, 6000 species features:', JSON.stringify({ ...r, xs: undefined }))
    expect(r.cpuMs).toBeLessThan(3000)
  })

  it('a single particle travels a visible distance in 2 seconds', () => {
    const wide: MapConnectionFeature = {
      type: 'Feature', properties: { dataset: 'crews', color: '#0f0' } as never,
      geometry: { type: 'LineString', coordinates: [[-90, 0], [0, 20], [90, 0]] },
    }
    const r = simulate([wide], 2, 60, { particleMaxCount: 1, particleSpawnRate: 1 })
    const travelled = r.xs.length ? Math.abs((r.xs[r.xs.length - 1] as number) - (r.xs[0] as number)) : 0
    console.log('[particles] 2s single particle travelled px:', Math.round(travelled), 'of ~400px path')
    expect(travelled).toBeGreaterThan(30)
  })
})
