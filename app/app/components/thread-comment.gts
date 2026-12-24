// One comment of a thread card: its author and time, its text or its edit form, and the actions of
// its author. The card (`ThreadCard`) keeps the state, and does the work.
import type { TOC } from '@ember/component/template-only'
import { on } from '@ember/modifier'
import { fn } from '@ember/helper'
import { Button } from '@ember-joinery/ember'
import { nameOf } from 'kb/lib/records'
import type { Comment } from 'kb/lib/records'
import { timeAgo } from 'kb/lib/time'
import CommentComposer from './comment-composer.gts'

const author = (comment: Comment): string => nameOf(comment.author)
const ago = (iso: string | undefined): string => timeAgo(iso)

/** The question before a delete. */
const ConfirmDelete: TOC<{ Args: { onYes: () => unknown; onNo: () => void } }> = <template>
  <div class='kb-confirm' role='group' aria-label='Delete the comment?' data-test-confirm-delete>
    <span>Delete this comment?</span>
    <Button @variant='destructive' @size='sm' data-test-delete-yes {{on 'click' @onYes}}>
      Delete
    </Button>
    <Button @variant='ghost' @size='sm' data-test-delete-no {{on 'click' @onNo}}>Keep</Button>
  </div>
</template>

const CommentActions: TOC<{
  Args: { comment: Comment; onEdit: (c: Comment) => void; onDelete: (c: Comment) => void }
}> = <template>
  <div class='kb-comment-actions'>
    <Button @variant='ghost' @size='sm' data-test-comment-edit {{on 'click' (fn @onEdit @comment)}}>
      Edit
    </Button>
    <Button
      @variant='ghost'
      @size='sm'
      data-test-comment-delete
      {{on 'click' (fn @onDelete @comment)}}
    >
      Delete
    </Button>
  </div>
</template>

export interface ThreadCommentSignature {
  Args: {
    comment: Comment
    /** True when the signed-in user wrote the comment. */
    mine: boolean
    /** True when the card edits this comment, or asks about its delete. */
    editing: boolean
    confirming: boolean
    onEdit: (comment: Comment) => void
    onSave: (body: string) => unknown
    onAskDelete: (comment: Comment) => void
    onDelete: () => unknown
    /** Closes the form or the question. */
    onClose: () => void
    onTyping?: () => void
  }
}

const ThreadComment: TOC<ThreadCommentSignature> = <template>
  <li class='kb-comment' data-test-comment={{@comment.id}}>
    <p class='kb-comment-head'>
      <strong data-test-comment-author>{{author @comment}}</strong>
      <span class='kb-muted'>{{ago @comment.createdAt}}</span>
      {{#if @comment.editedAt}}<span
          class='kb-muted'
          data-test-comment-edited
        >(edited)</span>{{/if}}
    </p>
    {{#if @comment.deleted}}
      <p class='kb-comment-body kb-muted' data-test-comment-body>Comment deleted.</p>
    {{else if @editing}}
      <CommentComposer
        @name='edit-{{@comment.id}}'
        @label='Edit the comment'
        @submitLabel='Save'
        @body={{@comment.body}}
        @onSubmit={{@onSave}}
        @onCancel={{@onClose}}
        @onTyping={{@onTyping}}
        data-test-edit-form
      />
    {{else}}
      <p class='kb-comment-body' data-test-comment-body>{{@comment.body}}</p>
      {{#if @confirming}}
        <ConfirmDelete @onYes={{@onDelete}} @onNo={{@onClose}} />
      {{else if @mine}}
        <CommentActions @comment={{@comment}} @onEdit={{@onEdit}} @onDelete={{@onAskDelete}} />
      {{/if}}
    {{/if}}
  </li>
</template>

export default ThreadComment
