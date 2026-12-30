// FR-1 of the re-skin: the workspace styles take each colour from a livery token. `pnpm test` runs
// it with `node --test scripts/*.test.mjs`. app.css, comments.css and notes.css use the variables of
// Joinery, and are not in the check.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

const STYLES = new URL('../app/app/styles/', import.meta.url)
/** The token file: the one place for colour values. */
const TOKENS = 'livery.css'
/** The workspace styles: only tokens. */
const WORKSPACE = ['workspace.css']

/** A colour value: a hex colour, a colour function, or a named colour. */
const COLOUR =
  /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(|\b(?:white|black|red|green|blue|gray|grey|orange|yellow|purple|pink|brown)\b/i

/** Each declaration of a CSS file, as `[property, value]`, with no comments. */
function declarations(name) {
  const css = readFileSync(new URL(name, STYLES), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  return [...css.matchAll(/([-\w]+)\s*:\s*([^;{}]+);/g)].map(([, property, value]) => [
    property,
    value.trim(),
  ])
}

/** The colour value in `value`, or null. `color-mix(in oklab, …)` names a space, not a colour. */
const colourIn = value => value.replace(/color-mix\(in \w+,/g, '').match(COLOUR)?.[0] ?? null

describe('the colours of the workspace styles', () => {
  for (const name of WORKSPACE) {
    it(`${name} uses only the livery tokens`, () => {
      const found = declarations(name).filter(([, value]) => colourIn(value))
      assert.deepEqual(found, [], `${name} has colour values that are not tokens`)
    })
  }

  it(`${TOKENS} has colour values only in the --ly- tokens`, () => {
    const found = declarations(TOKENS).filter(
      ([property, value]) => colourIn(value) && !property.startsWith('--ly-'),
    )
    assert.deepEqual(found, [], `${TOKENS} maps a variable to a colour value, not to a token`)
  })

  it(`${TOKENS} has no transition when the user asks for reduced motion (NFR-2)`, () => {
    const css = readFileSync(new URL(TOKENS, STYLES), 'utf8')
    assert.match(
      css,
      /prefers-reduced-motion: reduce\)\s*\{\s*:root,\s*\[data-kb-workspace\]\s*\{\s*--ly-duration: 0ms;/,
    )
    assert.match(css, /--ly-duration: (1\d\d|200)ms;/, 'a pane moves in 200 ms or less')
  })

  it('finds a colour value', () => {
    assert.equal(colourIn('1px solid #fff'), '#fff')
    assert.equal(colourIn('rgb(0 0 0 / 0.4)'), 'rgb(')
    assert.equal(colourIn('color-mix(in oklab, var(--ly-accent) 12%, var(--ly-surface))'), null)
    assert.equal(colourIn('var(--ly-paper)'), null)
  })
})
