// The tenants of one server process (ADR-0001). Each tenant gets its own context: a database that
// row-level security limits to the tenant, its index, and its write rules, anchor check and
// publish. One Dovetail server serves all tenants: a room name starts with the slug of its tenant
// (`acme-labs/page:<page id>`), and the hooks of Dovetail go to the context of that tenant.
import type {
  DocPersistence,
  DovetailServer,
  NotifyPayload,
  WriteContext,
  WriteResult,
} from '@dovetail-ts/server'
import { fromBase64, toBase64 } from '@dovetail-ts/protocol'
import * as Y from 'yjs'
import { authorizeRoom, isKbRoom } from './access.ts'
import type { Access, Grant, Role } from './access.ts'
import { tenantDb } from './db.ts'
import type { Db } from './db.ts'
import { tenantDrive } from './drive.ts'
import type { TenantDrive } from './drive.ts'
import type { Feed } from './feed.ts'
import type { GitHub } from './github.ts'
import { IndexSource, emptyIndex } from './index-source.ts'
import type { People } from './people.ts'
import { Publisher } from './publish.ts'
import { Reanchor } from './reanchor.ts'
import { Repos } from './repos.ts'
import { SqlDocPersistence } from './stores.ts'
import { LinkError } from './team-databases.ts'
import type { TeamDatabases } from './team-databases.ts'
import { SLUG, TenantStore } from './tenants.ts'
import type { Tenant } from './tenants.ts'
import type { KbUser } from './types.ts'
import { Writes } from './writes.ts'

/** The id of the configured tenant (KB_INDEX). Its slug is KB_TENANT. */
export const CONFIGURED_TENANT = 'ember-workbench'

/** Everything that one tenant needs to serve a request or a room. */
export interface TenantContext {
  tenant: Tenant
  /** The database of the tenant only. */
  db: Db
  /** False when the server cannot open the link to the database: each query then gives the reason. */
  opens: boolean
  repos: Repos
  index: IndexSource
  docs: SqlDocPersistence
  feed: Feed
  reanchor: Reanchor
  writes: Writes
  publisher: Publisher
  /** The files of the tenant. Null: the drive is off (KB_DRIVE). */
  drive: TenantDrive | null
  people(): People
  /** The grant of a user (or nobody) in the tenant. */
  grant(user: KbUser | null): Promise<Grant>
}

/** A room of a tenant: `<slug>/<room>`. */
export function splitRoom(room: string): { slug: string; inner: string } | null {
  const at = room.indexOf('/')
  if (at < 1) return null
  const slug = room.slice(0, at)
  const inner = room.slice(at + 1)
  return SLUG.test(slug) && isKbRoom(inner) ? { slug, inner } : null
}

export interface ConfiguredTenant {
  /** KB_TENANT. */
  slug: string
  access: Access
  index: IndexSource
  people: () => People
  /** Null when GITHUB_TOKEN is not set. */
  github: GitHub | null
  workbenchRepo: string
  workbenchDir: string
}

export interface TenantHubOptions {
  db: Db
  store: TenantStore
  configured: ConfiguredTenant
  /** The index of an installed tenant. Default: an empty index. */
  indexFor?: (tenant: Tenant) => Promise<IndexSource>
  /** The role of a user in an installed tenant. Default: the memberships table. */
  roleOf?: (tenant: Tenant, user: KbUser) => Promise<Role | null>
  /** The GitHub of an installed tenant, for its publish. Default: none. */
  githubFor?: (tenant: Tenant) => Promise<GitHub | null>
  /** The team databases (ADR-0008). Default: each tenant on the shared database. */
  databases?: TeamDatabases
  /** `KB_DRIVE`: each tenant has a drive. Default: none has. */
  drive?: boolean
  onError: (error: unknown) => void
}

export class TenantHub {
  readonly store: TenantStore
  readonly #o: TenantHubOptions
  readonly #contexts = new Map<string, Promise<TenantContext | null>>()
  #dovetail: DovetailServer<KbUser> | null = null

  constructor(options: TenantHubOptions) {
    this.#o = options
    this.store = options.store
  }

  /** The Dovetail server, for the feeds of the tenants. */
  attach(dovetail: DovetailServer<KbUser>): void {
    this.#dovetail = dovetail
  }

  get configuredSlug(): string {
    return this.#o.configured.slug
  }

  /** The context of a tenant by slug, or null when there is no active tenant with that slug. */
  async get(slug: string): Promise<TenantContext | null> {
    if (!SLUG.test(slug)) return null
    const known = this.#contexts.get(slug)
    if (known) return known
    // In the map before the read of the row: a `forget` during the read then removes it.
    const made = this.#load(slug)
    this.#contexts.set(slug, made)
    const drop = () => {
      if (this.#contexts.get(slug) === made) this.#contexts.delete(slug)
    }
    // A context with no database is for one request: the owner can link the database again.
    made.then(context => (context?.opens ? undefined : drop()), drop)
    return made
  }

  async #load(slug: string): Promise<TenantContext | null> {
    const tenant = await this.store.bySlug(slug)
    return tenant?.state === 'active' ? this.#make(tenant) : null
  }

  /** The context of the configured tenant. */
  async configured(): Promise<TenantContext> {
    const context = await this.get(this.#o.configured.slug)
    if (!context) throw new Error('The configured tenant is missing.')
    return context
  }

  /** The contexts that the process has made. */
  async loaded(): Promise<TenantContext[]> {
    const settled = await Promise.allSettled(this.#contexts.values())
    return settled.flatMap(s => (s.status === 'fulfilled' && s.value ? [s.value] : []))
  }

  /** Forgets the context of a tenant, so the next request reads its row and makes it again. */
  forget(slug: string): void {
    this.#contexts.delete(slug)
  }

  async #make(tenant: Tenant): Promise<TenantContext> {
    const { onError } = this.#o
    const configured = tenant.id === CONFIGURED_TENANT ? this.#o.configured : null
    const { opens, ...route } = await this.#databaseOf(tenant)
    const db = tenantDb(route.db, tenant.id, { readOnly: route.readOnly })
    const repos = new Repos(db, tenantDb(this.#o.db, tenant.id))
    const index = await this.#indexOf(tenant)
    const people: () => People = configured ? configured.people : () => new Map()
    const feed = this.#feed(tenant)
    const docs = new SqlDocPersistence(db, {
      merge: updates => toBase64(Y.mergeUpdates(updates.map(fromBase64))),
    })
    const reanchor = new Reanchor({ repos, index, feed, onError })
    const writes = new Writes({ repos, index, feed, reanchor, people, onError })
    const target = configured ?? (await this.#publishTarget(tenant))
    const { github, workbenchRepo, workbenchDir } = target
    const stores = { repos, docs, index, feed }
    const publisher = new Publisher({ ...stores, github, workbenchRepo, workbenchDir, onError })
    const grant = (user: KbUser | null) => this.#grant(tenant, user)
    const drive = this.#o.drive ? tenantDrive(tenant.id, db, docs) : null
    const parts = { repos, index, docs, feed, reanchor, writes, publisher, drive, people, grant }
    return { tenant, db, opens, ...parts }
  }

  /**
   * The database of a tenant. When the server cannot open its link (KB_DATABASE_KEY changed), each
   * query gives the reason. The routes of the storage do not need this database, so the owner can
   * still link it again.
   */
  async #databaseOf(tenant: Tenant): Promise<{ db: Db; readOnly: boolean; opens: boolean }> {
    try {
      const route = await this.#o.databases?.route(tenant.id)
      return { db: this.#o.db, readOnly: false, ...route, opens: true }
    } catch (error) {
      if (!(error instanceof LinkError)) throw error
      const refuse = () => Promise.reject(error)
      const db = { query: refuse, transaction: refuse, close: async () => {} }
      return { db, readOnly: false, opens: false }
    }
  }

  /** Where the notes of an installed tenant go: its own repos, and no Workbench repo. */
  async #publishTarget(
    tenant: Tenant,
  ): Promise<Pick<ConfiguredTenant, 'github' | 'workbenchRepo' | 'workbenchDir'>> {
    const github = (await this.#o.githubFor?.(tenant)) ?? null
    return { github, workbenchRepo: '', workbenchDir: '' }
  }

  async #indexOf(tenant: Tenant): Promise<IndexSource> {
    if (tenant.id === CONFIGURED_TENANT) return this.#o.configured.index
    if (this.#o.indexFor) return this.#o.indexFor(tenant)
    const memory = emptyIndex(tenant.account)
    const index = new IndexSource({ location: `memory:${tenant.slug}`, memory })
    await index.load()
    return index
  }

  /** The grant of a user (or nobody) in a tenant. */
  async #grant(tenant: Tenant, user: KbUser | null): Promise<Grant> {
    if (tenant.id === CONFIGURED_TENANT) return this.#o.configured.access.grant(user)
    const role = user ? await this.#roleOf(tenant, user) : null
    const repos = await this.store.repos(tenant.id)
    const publicRead = tenant.publicRead && repos.length > 0 && repos.every(r => !r.private)
    return { role, publicRead, publicComments: false }
  }

  async #roleOf(tenant: Tenant, user: KbUser): Promise<Role | null> {
    if (this.#o.roleOf) return this.#o.roleOf(tenant, user)
    return (await this.store.membership(tenant.id, user.id))?.role ?? null
  }

  /** The feed of a tenant: its rooms have its prefix, and its notifications name it. */
  #feed(tenant: Tenant): Feed {
    return {
      publish: (room, document) => void this.#dovetail?.publish(`${tenant.slug}/${room}`, document),
      notify: async (userId: string, payload: NotifyPayload) => {
        if (!this.#dovetail) throw new Error('The Dovetail server is not ready.')
        return this.#dovetail.notify(userId, {
          ...payload,
          attributes: { ...payload.attributes, org: tenant.slug, tenant: tenant.id },
        })
      },
    }
  }

  // ---- the hooks of Dovetail ----

  /** `authorize`: the user room, or a room of a tenant with the grant of the user there. */
  async authorize(user: KbUser | null, room: string, action: 'join' | 'write'): Promise<boolean> {
    if (!user) return false
    if (room === `user:${user.id}`) return true
    const split = splitRoom(room)
    const context = split ? await this.get(split.slug) : null
    if (!split || !context) return false
    if (!authorizeRoom(user, await context.grant(user), split.inner, action)) return false
    // The trash closes the room of a file.
    return split.inner.startsWith('file:')
      ? ((await context.drive?.isOpen(split.inner)) ?? false)
      : true
  }

  /** `handleWrite`: the write rules of the tenant, with the room of the tenant. */
  async handleWrite(write: WriteContext<KbUser>): Promise<WriteResult> {
    const split = splitRoom(write.room)
    const context = split ? await this.get(split.slug) : null
    if (!split || !context) {
      return {
        ok: false,
        status: 404,
        errors: [{ status: '404', title: 'Not found', detail: `No room ${write.room}.` }],
      }
    }
    return context.writes.handle({ ...write, room: split.inner })
  }

  /** The doc store of Dovetail: each room goes to the doc store of its tenant. */
  docs(): DocPersistence {
    const of = async (room: string) => {
      const split = splitRoom(room)
      const context = split ? await this.get(split.slug) : null
      if (!split || !context) throw new Error(`No tenant for the room ${room}.`)
      return { docs: context.docs, inner: split.inner }
    }
    return {
      append: async (room, doc, update) => {
        const { docs, inner } = await of(room)
        await docs.append(inner, doc, update)
      },
      load: async (room, doc) => {
        const { docs, inner } = await of(room)
        return docs.load(inner, doc)
      },
    }
  }
}
