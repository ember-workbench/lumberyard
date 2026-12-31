// Paints ranges of this document with the CSS Custom Highlight API. The DOM does not change.
import type { Mark } from '../app/lib/frame-messages.ts'
import { HIGHLIGHT } from '../app/lib/highlights.ts'

/** Paints each layer, the last one on top. A layer with no range goes away. */
export function paint(layers: Partial<Record<Mark['look'], Range[]>>): void {
  if (!('highlights' in CSS)) return
  for (const [look, name] of Object.entries(HIGHLIGHT) as [Mark['look'], string][]) {
    const ranges = layers[look] ?? []
    // A layer that is there keeps its place in the order.
    CSS.highlights.delete(name)
    if (ranges.length) CSS.highlights.set(name, new Highlight(...ranges))
  }
}
