// The head of a note: where it goes in the tree, its title, its status, its publish state, its owner
// and its last change. An owner or an editor of the team can open the form of the details.
import Component from '@glimmer/component'
import { service } from '@ember/service'
import { on } from '@ember/modifier'
import { LinkTo } from '@ember/routing'
import { Badge, Button } from '@ember-joinery/ember'
import { DocumentStatus, PublishState } from 'kb/lib/enums'
import { nameOf } from 'kb/lib/records'
import type { Document } from 'kb/lib/records'
import { timeAgo } from 'kb/lib/time'
import type KbService from 'kb/services/kb'

/** The project, the group and the page above the note. */
class NoteWhere extends Component<{ Args: { note: Document } }> {
  @service declare kb: KbService

  get projectName(): string {
    const slug = this.args.note.project ?? ''
    return this.kb.project(slug)?.name ?? (slug === 'workbench' ? 'Workbench' : slug)
  }

  get groupTitle(): string {
    const note = this.args.note
    if (!note.group) return ''
    return (
      this.kb.project(note.project)?.groups.find(group => group.id === note.group)?.title ??
      note.group
    )
  }

  get parentId(): string | null {
    return this.args.note.parent ?? null
  }

  get parentTitle(): string {
    return this.parentId ? this.kb.pageTitle(this.parentId) : ''
  }

  <template>
    <p class='kb-muted kb-note-where' data-test-note-where>
      {{this.projectName}}{{#if this.groupTitle}} · {{this.groupTitle}}{{/if}}
      {{#if this.parentId}}
        · under
        <LinkTo
          @route='page'
          @model={{this.parentId}}
          data-test-note-parent
        >{{this.parentTitle}}</LinkTo>
      {{/if}}
    </p>
  </template>
}

export interface NoteHeadSignature {
  Args: {
    note: Document
    /** True when the user cannot change the note: a member of the team. */
    readOnly: boolean
    /** True when the form of the details is closed: the button that opens it shows. */
    canEdit: boolean
    onEdit: () => void
  }
}

export default class NoteHead extends Component<NoteHeadSignature> {
  get status(): DocumentStatus {
    return this.args.note.status ?? DocumentStatus.Draft
  }

  get publish(): PublishState {
    return this.args.note.publish?.state ?? PublishState.None
  }

  get owner(): string {
    return nameOf(this.args.note.owner)
  }

  get changed(): string {
    return timeAgo(this.args.note.updatedAt)
  }

  <template>
    <header class='kb-note-head'>
      <NoteWhere @note={{@note}} />
      <h1 data-test-note-title>{{@note.title}}</h1>
      <div class='kb-note-meta'>
        <Badge @variant={{this.status.badge}} class={{this.status.className}} data-test-note-status>
          {{this.status.label}}
        </Badge>
        <Badge
          @variant={{this.publish.badge}}
          class={{this.publish.className}}
          data-test-note-publish-state
        >
          {{this.publish.label}}
        </Badge>
        <span class='kb-muted'>
          <span data-test-note-owner>{{this.owner}}</span>
          · changed
          {{this.changed}}
        </span>
        {{#if @readOnly}}
          <span class='kb-muted' data-test-note-read-only>You can read this note. Only an owner or
            an editor of the team can change it.</span>
        {{else if @canEdit}}
          <Button @variant='outline' @size='sm' data-test-note-edit-details {{on 'click' @onEdit}}>
            Edit the details
          </Button>
        {{/if}}
      </div>
    </header>
  </template>
}
