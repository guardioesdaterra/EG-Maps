/**
 * lib/visibility-pause.ts
 * @why Pause rAF-driven animation loops when nobody can see them: the tab is
 *      hidden OR the element is scrolled out of the viewport. Inside an
 *      iframe (Squarespace/Vulcan embed), IntersectionObserver measures
 *      against the top-level viewport, so an off-screen embed pauses too.
 * @functions watchVisibility
 * @deps none (DOM only)
 */

/**
 * Calls `onChange(visible)` whenever the combined visibility of the document
 * and `el` changes. `visible` is true only while the tab is active AND the
 * element intersects the viewport. Returns a cleanup function.
 */
export function watchVisibility(el: Element | null, onChange: (_visible: boolean) => void): () => void {
  if (typeof document === 'undefined') return () => {}

  let elVisible = true
  let docVisible = !document.hidden
  let last = elVisible && docVisible

  const emit = () => {
    const next = elVisible && docVisible
    if (next === last) return
    last = next
    onChange(next)
  }

  let observer: IntersectionObserver | null = null
  if (el && typeof IntersectionObserver !== 'undefined') {
    observer = new IntersectionObserver((entries) => {
      const entry = entries[entries.length - 1]
      elVisible = entry ? entry.isIntersecting : true
      emit()
    }, { threshold: 0 })
    observer.observe(el)
  }

  const onVisibilityChange = () => {
    docVisible = !document.hidden
    emit()
  }
  // Defensive: some test doubles provide a partial `document`.
  if (typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', onVisibilityChange)
  }

  return () => {
    observer?.disconnect()
    if (typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }
}
