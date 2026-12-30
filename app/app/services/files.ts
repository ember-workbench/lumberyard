// The files of the team (ADR-0011): the client of the drive of the server (CONTRACT.md, "The
// drive"). `<Drive>` of `@inlay-ts/ember` works on it.
import Service, { service } from '@ember/service'
import type { DocumentEntry, Drive } from '@inlay-ts/storage'
import { DriveClientError, createDriveClient } from '@inlay-ts/storage/http'
import { orgApi } from 'kb/lib/org'
import type ApiService from './api.ts'

/** The answers for an id with no document: nothing, a folder, or an id that no entry can have. */
const NO_DOCUMENT = new Set<string>(['not-found', 'wrong-type', 'bad-id'])

export default class FilesService extends Service {
  @service declare api: ApiService

  /** The drive of the current team. */
  readonly drive: Drive = createDriveClient({
    baseUrl: orgApi('/drive'),
    fetch: (url, init) => this.api.fetch(url, init),
  })

  /** The document with this id, or null: it is not there, or it is in the trash. */
  async find(id: string): Promise<DocumentEntry | null> {
    try {
      const [folder] = await this.drive.foldersOf(id)
      const entries = folder ? await this.drive.list(folder.id) : await this.drive.unfiled()
      return entries.find((entry): entry is DocumentEntry => entry.id === id) ?? null
    } catch (error) {
      if (error instanceof DriveClientError && NO_DOCUMENT.has(error.code)) return null
      throw error
    }
  }
}

declare module '@ember/service' {
  interface Registry {
    files: FilesService
  }
}
