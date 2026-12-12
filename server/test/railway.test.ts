// The deploy on Railway (ADR-0010): `railway.json` (the build and the health check of Railway) and
// `railyard.json` (the services, the settings and the domain, for `railyard deploy`). These tests
// keep the two files true to the Dockerfile and to the settings of the server.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { after, before, describe, it } from 'node:test'
import { readConfig } from '../src/config.ts'
import type { Db } from '../src/db.ts'
import { testDb } from './helpers.ts'
import { testKb } from './kb.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (path: string) => readFileSync(`${ROOT}${path}`, 'utf8')

interface RailwayConfig {
  build: { builder: string; dockerfilePath: string; watchPatterns: string[] }
  deploy: { healthcheckPath: string; healthcheckTimeout: number; restartPolicyType: string }
}
interface ServiceSpec {
  image?: string
  repo?: string
  branch?: string
  variables?: Record<string, string>
  volume?: { mountPath: string }
  domain?: { port?: number; custom?: string }
}
interface StackSpec {
  projectId: string
  environmentId: string
  services: Record<string, ServiceSpec>
}

const railway = JSON.parse(read('railway.json')) as RailwayConfig
const stack = JSON.parse(read('railyard.json')) as StackSpec
const server = stack.services['lumberyard']
const postgres = stack.services['postgres']

/** The settings that hold a secret. They go into Railway only, never into a file of the repo. */
const SECRETS = [
  'KB_SECRET',
  'KB_DATABASE_KEY',
  'KB_LOAD_SECRET',
  'KB_API_TOKENS',
  'CRON_SECRET',
  'GITHUB_CLIENT_SECRET',
  'GITHUB_APP_PRIVATE_KEY',
  'GITHUB_APP_WEBHOOK_SECRET',
  'GITHUB_TOKEN',
  'POSTGRES_PASSWORD',
]

let db: Db

before(async () => {
  db = await testDb()
})

after(async () => {
  await db.close()
})

describe('railway.json', () => {
  it('builds the Dockerfile at the root of the repo', () => {
    assert.equal(railway.build.builder, 'DOCKERFILE')
    assert.equal(railway.build.dockerfilePath, 'Dockerfile')
    assert.ok(existsSync(`${ROOT}Dockerfile`))
  })

  it('watches only paths of the repo, and the paths that go into the image', () => {
    for (const pattern of railway.build.watchPatterns) {
      const top = pattern.replace(/\/\*\*$/, '')
      assert.ok(existsSync(`${ROOT}${top}`), `${pattern} is a path of the repo`)
    }
    for (const path of ['server/**', 'app/**', 'packages/**', 'pnpm-lock.yaml', 'Dockerfile'])
      assert.ok(railway.build.watchPatterns.includes(path), `a change of ${path} deploys`)
    assert.ok(
      !railway.build.watchPatterns.some(p => p.startsWith('docs')),
      'a docs change does not deploy',
    )
  })

  it('checks a route that answers 200, and restarts the server when it fails', async t => {
    assert.equal(railway.deploy.restartPolicyType, 'ON_FAILURE')
    const { kb } = await testKb(db)
    t.after(() => kb.close())
    const answer = await kb.app.request(`http://kb.test${railway.deploy.healthcheckPath}`)
    assert.equal(answer.status, 200)
  })
})

describe('railyard.json', () => {
  it('deploys main of this repo, and keeps Postgres on a volume', () => {
    assert.ok(server && postgres, 'the services lumberyard and postgres')
    assert.equal(server.repo, 'joegaudet/lumberyard')
    assert.equal(server.branch, 'main')
    assert.match(postgres.image ?? '', /^postgres:\d+$/)
    assert.ok(postgres.volume?.mountPath)
    assert.ok(
      postgres.variables?.['PGDATA']?.startsWith(`${postgres.volume.mountPath}/`),
      'the data is in a folder of the volume',
    )
  })

  it('connects the server to the Postgres of the project, on the private network', () => {
    assert.equal(server?.variables?.['DATABASE_URL'], '${{postgres.DATABASE_URL}}')
    assert.match(postgres?.variables?.['DATABASE_URL'] ?? '', /@\$\{\{RAILWAY_PRIVATE_DOMAIN\}\}:/)
  })

  it('gives the domain the port of the server and of the image', () => {
    const port = server?.variables?.['PORT']
    assert.equal(String(server?.domain?.port), port)
    assert.match(read('Dockerfile'), new RegExp(`^EXPOSE ${port}$`, 'm'))
    assert.equal(`https://${server?.domain?.custom}`, server?.variables?.['KB_PUBLIC_URL'])
  })

  it('has no secret and no setting of a dev run', () => {
    for (const [name, service] of Object.entries(stack.services))
      for (const key of Object.keys(service.variables ?? {})) {
        assert.ok(!SECRETS.includes(key), `${name}: ${key} goes into Railway only`)
        assert.ok(!key.startsWith('KB_DEV_'), `${name}: ${key} is for a dev run only`)
      }
  })

  it('sets only settings that the server reads, and the server starts with them', () => {
    const source = read('server/src/config.ts')
    const variables = server?.variables ?? {}
    for (const key of Object.keys(variables))
      assert.ok(source.includes(`env['${key}']`), `the server reads ${key}`)

    const warnings: string[] = []
    const config = readConfig(
      { ...variables, NODE_ENV: 'production', KB_SECRET: 'x'.repeat(48) },
      message => void warnings.push(message),
    )
    assert.equal(config.port, Number(variables['PORT']))
    assert.equal(config.publicUrl, variables['KB_PUBLIC_URL'])
    assert.equal(config.index, variables['KB_INDEX'])
    assert.equal(config.devLogin, false)
    assert.equal(config.bus, false, 'one replica: no bus')
    assert.ok(!warnings.some(w => w.startsWith('KB_EDITORS')), 'the editors are set')
  })
})
