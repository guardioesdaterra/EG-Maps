import { describe, expect, it } from 'vitest'
import { withRegionDim } from '@/composables/useCrewPostMessage'

const factor = ['case', ['in', ['get', 'region'], ['literal', ['Europe']]], 1.0, 0.2]

/** True when ["zoom"] appears anywhere other than as the input of a top-level interpolate/step. */
function zoomNested(expr: unknown, top = true): boolean {
  if (!Array.isArray(expr)) return false
  if (top && (expr[0] === 'interpolate' || expr[0] === 'step')) {
    return expr.slice(1).some((e, i) => !(e && Array.isArray(e) && e[0] === 'zoom' && ((expr[0] === 'interpolate' && i === 1) || (expr[0] === 'step' && i === 0))) && zoomNested(e, false))
  }
  if (expr[0] === 'zoom') return true
  return expr.some((e) => zoomNested(e, false))
}

describe('withRegionDim', () => {
  it('keeps zoom as the input of the top-level interpolate and multiplies each stop', () => {
    const base = ['interpolate', ['linear'], ['zoom'], 2, 0, 7, 0.3]
    const out = withRegionDim(base, factor) as unknown[]
    expect(out.slice(0, 3)).toEqual(['interpolate', ['linear'], ['zoom']])
    expect(out[3]).toBe(2)
    expect(out[4]).toEqual(['*', 0, factor])
    expect(out[5]).toBe(7)
    expect(out[6]).toEqual(['*', 0.3, factor])
    expect(zoomNested(out)).toBe(false)
  })
  it('the old shape ["*", interpolate(zoom), factor] is the invalid one', () => {
    expect(zoomNested(['*', ['interpolate', ['linear'], ['zoom'], 2, 0, 7, 1], factor])).toBe(true)
  })
  it('non-zoom bases are multiplied directly', () => {
    const base = ['case', ['boolean', ['feature-state', 'hover'], false], 0.38, 0.12]
    expect(withRegionDim(base, factor)).toEqual(['*', base, factor])
  })
})
