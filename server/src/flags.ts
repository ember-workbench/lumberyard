// `GET /api/flags`: the feature flags of the app for the current user, with the Benchdog
// evaluator (@benchdog-ts/core). `KB_FLAGS` is a Benchdog flag set: a path to a JSON file, or the
// JSON itself. With no flag set, each flag has its default.
import { readFile } from 'node:fs/promises'
import { evaluate } from '@benchdog-ts/core'
import type { Actor, FlagSet, GroupRegistry, Json } from '@benchdog-ts/core'
import { flagCheck } from './observe.ts'
import type { KbUser } from './types.ts'

/** The flags of the app and their defaults. */
export const DEFAULT_FLAGS = { 'kb.comments': true, 'kb.editing': false } as const satisfies Record<
  string,
  Json
>

/** The groups that a flag can name: `editors` and `signed-in`. */
export const GROUPS: GroupRegistry = {
  editors: actor => actor.attributes?.['editor'] === true,
  'signed-in': actor => actor.id !== '',
}

/** The flag of the rollout of WI-5: the accounts that can install the Lumberyard GitHub App. */
export const INSTALLS_FLAG = 'lumberyard.installs'

/** An account of GitHub, as the flag `lumberyard.installs` sees it. */
export interface InstallAccount {
  /** The login in lower case. It is the id of the actor, so `gates.actors` lists these. */
  id: string
  login: string
  type: string
}

/**
 * True when the account can install the GitHub App. With no flag `lumberyard.installs` in the
 * set, each account can. With the flag, only an account that the flag gives `true`: for example
 * one in `gates.actors`. A flag that is off lets no new account install.
 */
export function mayInstall(set: FlagSet, account: InstallAccount): boolean {
  if (!(INSTALLS_FLAG in set.flags)) return true
  const actor: Actor = { id: account.id, attributes: { login: account.login, type: account.type } }
  const result = evaluate<Json>(set, INSTALLS_FLAG, { actor }, false, { groups: GROUPS })
  flagCheck(INSTALLS_FLAG, result.variation)
  return result.value === true
}

export function parseFlagSet(value: unknown): FlagSet {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error('KB_FLAGS is not a Benchdog flag set')
  const flags = (value as Record<string, unknown>)['flags']
  if (typeof flags !== 'object' || flags === null || Array.isArray(flags))
    throw new Error('KB_FLAGS has no flags object')
  return value as FlagSet
}

/** The flag set of `KB_FLAGS`: inline JSON (it starts with `{`), a path, or none. */
export async function loadFlagSet(value: string | null): Promise<FlagSet> {
  if (!value) return { flags: {} }
  const text = value.trim().startsWith('{') ? value : await readFile(value, 'utf8')
  return parseFlagSet(JSON.parse(text))
}

/** The value of each flag for the user: the flags of the app, and each other flag of the set. */
export function flagsFor(set: FlagSet, user: KbUser | null, editor: boolean): Record<string, Json> {
  const actor: Actor | undefined = user
    ? { id: user.id, attributes: { login: user.login, editor } }
    : undefined
  const context = actor ? { actor } : {}
  const values: Record<string, Json> = {}
  // Each check goes on the span of the request (Benchdog Observe), when telemetry is on.
  const check = (key: string, fallback: Json): Json => {
    const result = evaluate<Json>(set, key, context, fallback, { groups: GROUPS })
    flagCheck(key, result.variation)
    return result.value
  }
  for (const [key, fallback] of Object.entries(DEFAULT_FLAGS)) values[key] = check(key, fallback)
  for (const key of Object.keys(set.flags)) {
    if (key in values) continue
    values[key] = check(key, null)
  }
  return values
}
