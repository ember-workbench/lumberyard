#!/usr/bin/env node
// `pnpm site:highlight`: highlights the code blocks of the landing page (docs/site/index.html)
// with Shiki, in the page itself. Thus the page loads no highlighter and no script from another
// host. Each block names its language: `<pre data-lang="bash"><code>…</code></pre>`. The script
// highlights the text of each block again, so run it after you change a block. Then it formats
// the page with Prettier, so `pnpm format:check` passes. scripts/site-highlight.test.mjs fails
// when a block is not highlighted.
//
//   pnpm site:highlight

import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const page = join(repoRoot, 'docs', 'site', 'index.html')

/**
 * The code theme of the Workbench sites (BRAND.md section 11). The theme names are only here (and in
 * THEMES of docs-app/app/highlight.ts for the guide). Each token gets `light-dark()` colours, so
 * a code block follows the scheme of the page: the landing page is dark. scripts/site-highlight.test.mjs checks the contrast of each colour on the
 * code background of site.css.
 */
export const THEMES = { light: 'github-light-high-contrast', dark: 'github-dark-high-contrast' }

/** A code block: the attributes of its `<pre>`, and the HTML in its `<code>`. */
const BLOCK = /<pre([^>]*)>\s*<code[^>]*>([\s\S]*?)<\/code>\s*<\/pre>/g

const NAMED = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }

/** The text of an HTML fragment: no tags, and each character reference decoded. */
export const text = fragment =>
  fragment
    .replace(/<[^>]+>/g, '')
    .replace(/&(?:#x([0-9a-fA-F]+)|#(\d+)|(\w+));/g, (reference, hex, decimal, name) => {
      if (hex) return String.fromCodePoint(parseInt(hex, 16))
      if (decimal) return String.fromCodePoint(Number(decimal))
      return NAMED[name] ?? reference
    })

/** Shiki, from docs-app: the guide uses it, and the root package does not depend on it. */
async function shiki() {
  const require = createRequire(join(repoRoot, 'docs-app', 'package.json'))
  return import(pathToFileURL(require.resolve('shiki')).href)
}

/** The HTML with each code block highlighted. A block with no `data-lang` is an error. */
export async function highlightBlocks(html) {
  const { codeToHtml } = await shiki()
  let out = ''
  let end = 0
  for (const match of html.matchAll(BLOCK)) {
    const [whole, attributes, body] = match
    const lang = attributes.match(/^\s+data-lang="([\w-]+)"\s*$/)?.[1]
    if (!lang)
      throw new Error(
        `site-highlight: the code block "${text(body).slice(0, 40)}" has no data-lang. Add its language.`,
      )
    const highlighted = await codeToHtml(text(body), {
      lang,
      themes: THEMES,
      defaultColor: 'light-dark()',
    })
    const tokens = highlighted.match(/<code>([\s\S]*)<\/code>/)[1]
    out += `${html.slice(end, match.index)}<pre data-lang="${lang}"><code>${tokens}</code></pre>`
    end = match.index + whole.length
  }
  return out + html.slice(end)
}

/** The page with each code block highlighted, in the form that Prettier gives it. */
export async function highlightPage(html, file = page) {
  const prettier = await import('prettier')
  const options = await prettier.resolveConfig(file)
  return prettier.format(await highlightBlocks(html), { ...options, filepath: file })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  writeFileSync(page, await highlightPage(readFileSync(page, 'utf8')))
  console.log('site-highlight: docs/site/index.html')
}
