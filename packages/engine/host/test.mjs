// The engine in a host app, on the real server: the host mounts it at /lumberyard, and the server
// is behind the prefix /api/lumberyard. It checks the deep links, the change of team, the files of
// a page, the logo, the live socket, the sign-out, and that the styles stay in the engine.
//
//   pnpm --filter engine-host test
//
// It uses the Chrome of the computer. It stops at the first failed step.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const ROOT = join(import.meta.dirname, '../../..')
const SERVER = 8791
// Not the default team of the app: a guest gets the team from the host.
const ORG = 'acme-labs'
const OTHER = 'other-team'
const PAGE = 'millwork/prd/2026-11-20-codegen'
const TITLE = 'Codegen from one contract'

process.env.KB_SERVER = `http://127.0.0.1:${SERVER}`
const server = spawn(process.execPath, ['src/dev.ts'], {
  cwd: join(ROOT, 'server'),
  env: { ...process.env, PORT: String(SERVER), KB_DRIVE: '1', KB_TENANT: ORG },
  stdio: 'ignore',
})
const BASE = 'http://localhost:4917'

/** Waits until `read` gives a true value. */
async function until(what, read) {
  const end = Date.now() + 20_000
  for (;;) {
    const value = await Promise.resolve(read()).catch(() => null)
    if (value) return value
    if (Date.now() > end) throw new Error(`Timeout: ${what}`)
    await new Promise(resolve => setTimeout(resolve, 100))
  }
}

// An old server on the port answers in its place: the exit of this one is the sign.
server.on(
  'exit',
  code => code && fail(new Error(`The server stopped with ${code}. Is port ${SERVER} in use?`)),
)
let host, browser
const problems = []
async function person(login) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  context.setDefaultTimeout(15_000)
  if (login) await signIn(context, login)
  const page = await context.newPage()
  page.on('pageerror', error => problems.push(`${login}: ${error.message}`))
  page.on('response', answer => {
    // Nobody is signed in: 401 from /api/me. The server does not have the team OTHER.
    const nobody = answer.status() === 401 && answer.url().endsWith('/api/me')
    const expected = nobody || answer.url().includes(`/${OTHER}/`)
    if (answer.status() >= 400 && !expected)
      problems.push(`${login}: HTTP ${answer.status()} ${answer.url()}`)
  })
  return page
}

/** Signs a login in, in the browser of a page, with no page load. */
async function signIn(context, login) {
  const answer = await context.request.post(`${BASE}/api/lumberyard/auth/dev`, {
    data: { login },
    headers: { origin: BASE },
  })
  assert.equal(answer.status(), 200, `the sign-in of ${login}`)
}

/** What the engine must not change in the host. */
const looks = page =>
  page.evaluate(() => {
    const of = (selector, names) => {
      const style = getComputedStyle(document.querySelector(selector))
      return names.map(name => style.getPropertyValue(name).trim())
    }
    const paint = ['color', 'background-color', 'font-family', 'font-size', 'margin', 'box-shadow']
    return {
      // Not the background: a full-screen shell of Joinery gives <html> the `--background` of the host.
      html: of('html', [
        'color',
        'font-family',
        'color-scheme',
        '--background',
        '--primary',
        '--fw-accent',
      ]),
      marks: { ...document.documentElement.dataset, class: document.documentElement.className },
      body: of('body', paint),
      header: of('.host-header', paint),
      link: of('#home', paint),
    }
  })

function fail(error) {
  console.error(error)
  process.exit(1)
}
process.on('exit', () => server.kill())

try {
  host = await preview({ root: import.meta.dirname, preview: { port: 4917, strictPort: true } })
  browser = await chromium.launch({ channel: 'chrome' })
  await until('the server', async () => (await fetch(`${process.env.KB_SERVER}/api/index`)).ok)
  const ana = await person('ana')
  const sockets = []
  ana.on('websocket', socket => sockets.push(new URL(socket.url()).pathname))
  await ana.goto(BASE)
  await ana.locator('#probe').waitFor()
  const before = await looks(ana)

  await ana.click('#open')
  await ana.waitForURL(`${BASE}/lumberyard/${ORG}`)
  const root = ana.locator('[data-kb-root]')
  await root.locator('.kb-tree-link').first().waitFor()
  assert.deepEqual(await looks(ana), before, 'the host keeps its look beside the engine')
  const logo = root.locator('img.kb-side-logo').first()
  assert.ok(await logo.evaluate(img => img.complete && img.naturalWidth > 0), 'the logo loads')
  await until('the socket', () => sockets.includes('/api/lumberyard/dovetail/ws'))
  const box = await root.locator('.kb-shell').boundingBox()
  assert.deepEqual([box.y, box.height], [48, 852], 'the workspace fills the window under the host')
  console.log('ok the engine opens in the host, with its logo and its socket')

  await root.locator('.kb-side-theme').click()
  await until('the dark theme', () => root.evaluate(e => e.dataset.theme === 'dark'))
  assert.equal(await root.evaluate(e => getComputedStyle(e).backgroundColor), 'rgb(20, 20, 22)')
  assert.deepEqual(await looks(ana), before, 'the dark theme stays in the engine')
  console.log('ok the theme of the engine stays in the engine')

  // The host and back, in one page load.
  await ana.evaluate(() => (window.sameLoad = true))
  await ana.click('#home')
  await ana.locator('#probe').waitFor()
  assert.deepEqual(await looks(ana), before, 'the host has its look again')
  await ana.click('#open')
  await root.locator('.kb-tree-link').first().click()
  await ana.waitForURL(/\/lumberyard\/[^/]+\/p\//)
  await root.locator('.kb-tree-link[aria-current="page"]').waitFor()
  assert.equal(await root.evaluate(e => e.dataset.theme), 'dark')
  assert.ok(await ana.evaluate(() => window.sameLoad), 'with no page load')
  console.log('ok a person leaves the engine and comes back')

  // Offline: the engine is in memory.
  await ana.click('#home')
  await ana.context().setOffline(true)
  await ana.click('#open')
  await root.locator('[data-test-user-menu]', { hasText: 'ana' }).waitFor()
  await ana.context().setOffline(false)

  // A phone: the drawer closes with the engine.
  await ana.setViewportSize({ width: 390, height: 800 })
  await root.locator('.kb-shell[data-narrow]').waitFor()
  await root.locator('.kb-menu-bar button[aria-label="Menu"]').click()
  await root.locator('.kb-shell[data-drawer="sidebar"]').waitFor()
  await ana.goBack()
  await ana.locator('#probe').waitFor()
  await ana.click('#open')
  await root.locator('.kb-shell[data-narrow]').waitFor()
  assert.equal(await root.locator('.kb-shell[data-drawer]').count(), 0, 'no open drawer')
  await ana.setViewportSize({ width: 1440, height: 900 })
  console.log('ok a return works offline, and with the drawer of a phone')

  const url = `${BASE}/lumberyard/${ORG}/p/${PAGE}`
  await ana.goto(url)
  await ana.reload()
  const frame = await until('the frame of the page', () =>
    ana.frames().find(f => f.url().includes(`/api/lumberyard/api/orgs/${ORG}/pages/${PAGE}`)),
  )
  await until('the text of the page', async () => (await frame.locator('h1').count()) > 0)
  const file = await frame.evaluate(() => new URL('a.svg', document.baseURI).pathname)
  assert.equal(
    file.replace(/\/~[\w.-]+\//, '/~link/'),
    `/api/lumberyard/api/orgs/${ORG}/files/~link/${PAGE}/a.svg`,
    'a file of the page is behind the prefix, with its signed link',
  )
  await root.locator('.kb-tree-link[aria-current="page"]', { hasText: TITLE }).waitFor()
  await root.locator('.kb-aside').waitFor()
  console.log('ok a deep link and a reload show the page, its files and its place in the tree')

  const bo = await person('bo')
  await bo.goto(`${BASE}/lumberyard/${ORG}/notes`)
  await ana.goto(`${BASE}/lumberyard/${ORG}/notes`)
  await root.locator('[data-test-notes-first]').click()
  await ana.waitForURL(`${BASE}/lumberyard/${ORG}/notes/new`)
  const form = root.locator('[data-test-new-note]')
  await form.getByLabel('Title').fill('Release plan')
  await form.getByLabel('Project').selectOption({ label: 'Millwork' })
  await form.locator('[data-test-fw-submit]').click()
  await ana.waitForURL(/\/lumberyard\/acme-labs\/notes\/[0-9a-f-]{36}$/)
  // Bo does not load the page again: the note comes through the socket.
  await bo.locator('[data-kb-root]', { hasText: 'Release plan' }).waitFor()
  await bo.goto(ana.url())
  await root.locator('[data-test-note] .ProseMirror').click()
  await ana.keyboard.type('Move the cables on Friday')
  await bo.locator('.ProseMirror', { hasText: 'Move the cables on Friday' }).waitFor()
  console.log('ok a note and its text go to another person, live, with the links under the host')

  // The files: the drive of Lumberyard, in the screen of Inlay.
  await root.getByRole('link', { name: 'Files' }).first().click()
  await ana.locator('[data-test-inlay-drive-new]').click()
  await ana.locator('[data-test-inlay-drive-choice]', { hasText: 'Outline' }).click()
  await ana.locator('[data-test-inlay-drive-name-field]').fill('Launch steps')
  await ana.locator('[data-test-inlay-drive-save]').click()
  await ana.waitForURL(/\/lumberyard\/[^/]+\/files\/.+/)
  await root.getByRole('button', { name: 'Add an item' }).click()
  await root.locator('[data-test-inlay-outline-field]').fill('Tag the release')
  await bo.goto(ana.url())
  await bo.locator('[data-test-file-body="outline"]', { hasText: 'Tag the release' }).waitFor()
  console.log('ok a file opens, and another person sees its text')

  await ana.goto(`${BASE}/lumberyard/${ORG}/not/a/page`)
  await root.locator('[data-test-route="not-found"]').waitFor()
  assert.equal(new URL(ana.url()).pathname, `/lumberyard/${ORG}/not/a/page`)

  // Another team loads the host again, at the path of the engine.
  await ana.goto(`${BASE}/lumberyard/${ORG}`)
  await root.locator('.kb-tree-link').first().waitFor()
  await ana.evaluate(team => {
    window.sameLoad = true
    history.pushState(null, '', `/lumberyard/${team}`)
    dispatchEvent(new PopStateEvent('popstate'))
  }, OTHER)
  await ana.waitForFunction(() => !window.sameLoad)
  assert.equal(new URL(ana.url()).pathname, `/lumberyard/${OTHER}`)
  console.log('ok another team loads the app again, under the path of the host')

  // Another person signs in to the host, with no page load.
  const shared = await person('ana')
  await shared.goto(`${BASE}/lumberyard/${ORG}`)
  await shared.locator('[data-test-user-menu]', { hasText: 'ana' }).waitFor()
  await shared.click('#home')
  await signIn(shared.context(), 'bo')
  await shared.evaluate(() => (window.sameLoad = true))
  await shared.click('#open')
  await shared.locator('[data-test-user-menu]', { hasText: 'bo' }).waitFor()
  assert.ok(await shared.evaluate(() => !window.sameLoad), 'a new load, with a client of bo')
  console.log('ok another person gets a live client of their own')

  await ana.goto(url)
  await root.locator('[data-test-user-menu]').click()
  await ana.locator('[data-test-sign-out]').click()
  await ana.waitForURL(`${BASE}/`)
  await ana.locator('#probe').waitFor()
  await ana.click('#open')
  await root.locator('[data-test-github-sign-in]').waitFor()
  console.log('ok the host signs out')

  const guest = await person(null)
  await guest.goto(`${BASE}/lumberyard`)
  await guest.waitForURL(`${BASE}/lumberyard/${ORG}`)
  await guest.locator('[data-test-github-sign-in]').first().click()
  await guest.waitForURL(`${BASE}/sign-in`)
  console.log('ok a guest signs in on the page of the host')

  assert.deepEqual(problems, [])
} catch (error) {
  console.error(error, problems)
  for (const [i, page] of browser
    .contexts()
    .flatMap(c => c.pages())
    .entries())
    await page.screenshot({ path: `failure-${i}.png` })
  process.exitCode = 1
} finally {
  await browser?.close()
  await host?.close()
  server.kill()
}
