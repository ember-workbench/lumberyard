// The demo on the landing page: two frames of the demo (Ana and Ben) share one fake server over a
// BroadcastChannel. Ana comments on the page in her frame, and the script checks that Ben's frame
// shows the comment and a notification. On a narrow screen, only Ana's frame shows, and its link
// opens Ben in a new tab on the same server. The person switch starts the app again as Cal, and
// the pull request page of the demo loads.
//
//   pnpm site:gate                    # builds docs/site, with docs/site/demo
//   node e2e/demo-two-frames.cjs      # serves docs/site at /lumberyard/, as Pages does
//
// It needs Playwright and Chromium (`npm i -g playwright && npx playwright install chromium`).
// It stops at the first failed step, and at each error in a browser console.
const { join } = require('node:path')
const { chromium } = require('playwright')

const SITE = join(__dirname, '..', 'docs', 'site')
const COMMENT = 'Which contract is it?'
const WAIT = 15000

const problems = []
const step = (...text) => console.log('ok', ...text)

function check(condition, text) {
  if (!condition) throw new Error(text)
}

function watch(page, who) {
  page.on('console', m => {
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource'))
      problems.push(`${who}: console: ${m.text()}`)
  })
  page.on('pageerror', e => problems.push(`${who}: page error: ${e.message}`))
  page.on(
    'response',
    r =>
      r.status() >= 400 &&
      r.url().startsWith('http://127.0.0.1') &&
      problems.push(`${who}: HTTP ${r.status()} ${r.url()}`),
  )
}

/** The frame of the demo whose URL has `as=<login>`. */
async function demoFrame(page, login) {
  for (let i = 0; i < 200; i++) {
    const frame = page.frames().find(f => f.url().includes(`/demo/?as=${login}`))
    if (frame) return frame
    await page.waitForTimeout(100)
  }
  throw new Error(`the frame of ${login} did not load`)
}

/**
 * The unread count of the inbox in a frame of the demo. A frame is as narrow as a phone, so the
 * inbox is in the closed drawer: the text comes from the DOM and not from the screen.
 */
async function unread(frame) {
  const text = await frame.locator('[data-test-inbox-button]').first().textContent()
  return Number(text.replace(/\D+/g, '') || 0)
}

/** Opens the side panel of a page, which has the comments. In a narrow frame, it is a drawer. */
async function openComments(frame) {
  await frame.locator('[data-test-inspector-toggle]').click({ timeout: WAIT })
  await frame.locator('[data-test-margin]').waitFor({ timeout: WAIT })
}

/** Reads `read` until `ok` holds, or the time runs out. */
async function until(read, ok, what) {
  const end = Date.now() + WAIT
  for (;;) {
    const value = await read()
    if (ok(value)) return value
    if (Date.now() > end) throw new Error(`${what}: ${JSON.stringify(value)}`)
    await new Promise(resolve => setTimeout(resolve, 100))
  }
}

/** The Skillsaw page in a frame of the demo (a blob URL), once its text is there. */
async function pageFrame(frame) {
  await frame.locator('[data-test-page-frame]').waitFor({ timeout: WAIT })
  const inner = await (await frame.locator('[data-test-page-frame]').elementHandle()).contentFrame()
  await inner.waitForSelector('main section#summary p', { timeout: WAIT })
  return inner
}

async function twoFrames(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  watch(page, 'wide')
  await page.goto(url)
  await page.locator('#demo').scrollIntoViewIfNeeded()
  const ana = await demoFrame(page, 'ana')
  const ben = await demoFrame(page, 'ben')
  const anaPage = await pageFrame(ana)
  await pageFrame(ben)
  step('the frames of Ana and Ben show the codegen PRD')

  const picked = await anaPage.evaluate(() => {
    const p = document.querySelector('main section#summary p')
    const text = document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode()
    const at = text.textContent.indexOf('Millwork reads')
    p.scrollIntoView({ block: 'center' })
    const range = document.createRange()
    range.setStart(text, at)
    range.setEnd(text, at + 'Millwork reads'.length)
    getSelection().removeAllRanges()
    getSelection().addRange(range)
    return range.toString()
  })
  await ana.locator('[data-test-add-comment]').click({ timeout: 5000 })
  await ana.getByLabel('Comment', { exact: true }).fill(COMMENT)
  await ana.locator('[data-test-margin] [data-test-fw-submit]').first().click()
  await ana
    .locator('[data-test-thread] [data-test-comment-body]', { hasText: COMMENT })
    .waitFor({ timeout: WAIT })
  step('Ana comments on', JSON.stringify(picked))

  await openComments(ben)

  await ben
    .locator('[data-test-thread] [data-test-comment-body]', { hasText: COMMENT })
    .waitFor({ timeout: WAIT })
  const quote = await ben.locator('[data-test-thread] [data-test-thread-quote]').first().innerText()
  check(quote.includes(picked), `Ben sees the quote ${JSON.stringify(quote)}, not ${picked}`)
  step("Ben's frame shows the comment of Ana, with its quote")

  // Ben owns the page, so a new thread on it is a notification for him.
  await until(
    () => unread(ben),
    n => n === 1,
    'the unread count of Ben is not 1',
  )
  step('Ben gets a notification')
  await page.close()
}

async function narrow(browser, url) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  watch(page, 'narrow')
  await page.goto(url)
  await page.locator('#demo').scrollIntoViewIfNeeded()
  await demoFrame(page, 'ana')
  check(
    !(await page.locator('.demo-second iframe').isVisible()),
    "Ben's frame shows on a narrow screen",
  )
  const link = page.getByRole('link', { name: 'Open as Ben in a new tab' })
  check(await link.isVisible(), 'no "Open as Ben in a new tab" link on a narrow screen')
  step('on a narrow screen, only the frame of Ana shows, with a link to Ben')

  // The link opens Ben in a new tab: it uses the server of Ana's frame over the same channel.
  const [tab] = await Promise.all([page.context().waitForEvent('page'), link.click()])
  watch(tab, 'tab')
  await pageFrame(tab.mainFrame())
  await openComments(tab.mainFrame())
  const people = await until(
    () => tab.locator('[data-test-margin] [data-test-dovetail-avatar-label]').allInnerTexts(),
    names => names.some(name => name.includes('Ana Lima')),
    'the tab of Ben does not show Ana on the page',
  )
  step('the new tab of Ben shares the server of Ana:', people.join(', '))
  await tab.close()
  await page.close()
}

async function personSwitch(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  watch(page, 'switch')
  await page.goto(`${url}demo/?as=ana#/ember-workbench/p/millwork/prd/2026-11-20-codegen`)
  await pageFrame(page.mainFrame())
  await page.getByRole('radio', { name: 'Cal Reyes' }).click()
  await page
    .locator('[data-test-demo-person="cal"][aria-checked="true"]')
    .waitFor({ timeout: WAIT })
  await page.locator('[data-test-page-frame]').waitFor({ timeout: WAIT })
  check(page.url().includes('as=cal'), `the URL does not name Cal: ${page.url()}`)
  step('the person switch starts the app again as Cal, on the same page')
  await page.close()
}

async function pullRequestPage(url) {
  for (const path of ['demo/pull-request.html', 'site.css', 'workbench-landing.css']) {
    const response = await fetch(`${url}${path}`)
    check(response.ok, `${path}: HTTP ${response.status}`)
  }
  step('the pull request page of the demo and its styles load')
}

async function main() {
  const { serve } = await import('../scripts/site-links.mjs')
  const { server, url } = await serve(SITE)
  const browser = await chromium.launch()
  try {
    await twoFrames(browser, `${url}lumberyard/`)
    await narrow(browser, `${url}lumberyard/`)
    await personSwitch(browser, `${url}lumberyard/`)
    await pullRequestPage(`${url}lumberyard/`)
    check(problems.length === 0, `errors in the browser:\n${problems.join('\n')}`)
    console.log('demo-two-frames: each step passed')
  } finally {
    await browser.close()
    server.close()
  }
}

main().catch(error => {
  console.error(`demo-two-frames: ${error.message}`)
  process.exitCode = 1
})
