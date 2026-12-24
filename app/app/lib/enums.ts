// The labels, the CSS classes and the badge variants of the enums of the contract.
//
// Millwork codegen 1.1.1 writes each enum class with its members and its `@is()` getters only,
// and its `extend` option takes shape and value classes, not enums. So this module adds the
// getters to the generated classes (declaration merging, and one getter on each prototype).
// Each value then carries its own label and class: `{{thread.state.label}}`,
// `class={{thread.state.className}}`.
import {
  CommentEventKind,
  DocumentKind,
  DocumentStatus,
  PublishState,
  ThreadState,
} from 'kb/generated/enums'

export { CommentEventKind, DocumentKind, DocumentStatus, PublishState, ThreadState }

/** The label of a kind of page, or the kind itself when the contract does not have it. */
export const kindLabel = (kind: string): string => DocumentKind.valueFor(kind)?.label ?? kind

/** The variants of a Joinery `Badge`. */
export type BadgeVariant = 'default' | 'secondary' | 'destructive' | 'outline'

declare module 'kb/generated/enums' {
  interface ThreadState {
    /** `kb-state kb-state--open`, for the badge and the margin. */
    readonly className: string
    readonly badge: BadgeVariant
  }
  interface DocumentStatus {
    readonly className: string
    readonly badge: BadgeVariant
  }
  interface DocumentKind {
    readonly className: string
  }
  interface PublishState {
    readonly className: string
    readonly badge: BadgeVariant
    /** What the publish panel says about the state. */
    readonly description: string
  }
}

interface Extras<T> {
  label: Record<string, string>
  className: (value: T) => string
  more?: Record<string, (value: T) => unknown>
}

function extend<T extends { value: string }>(
  cls: { prototype: T },
  { label, className, more = {} }: Extras<T>,
): void {
  const getters: PropertyDescriptorMap = {
    label: {
      get(this: T) {
        return label[this.value] ?? this.value
      },
      configurable: true,
    },
    className: {
      get(this: T) {
        return className(this)
      },
      configurable: true,
    },
  }
  for (const [name, read] of Object.entries(more)) {
    getters[name] = {
      get(this: T) {
        return read(this)
      },
      configurable: true,
    }
  }
  Object.defineProperties(cls.prototype, getters)
}

const badges = (map: Record<string, BadgeVariant>) => (value: { value: string }) =>
  map[value.value] ?? 'secondary'

extend(ThreadState, {
  label: { open: 'Open', resolved: 'Resolved', outdated: 'Outdated' },
  className: value => `kb-state kb-state--${value.value}`,
  more: { badge: badges({ open: 'default', resolved: 'secondary', outdated: 'outline' }) },
})

extend(DocumentStatus, {
  label: { draft: 'Draft', 'in-review': 'In review', current: 'Current', superseded: 'Superseded' },
  className: value => `kb-status kb-status--${value.value}`,
  more: {
    badge: badges({
      draft: 'outline',
      'in-review': 'secondary',
      current: 'default',
      superseded: 'outline',
    }),
  },
})

extend(DocumentKind, {
  label: {
    'one-pager': 'One-pager',
    prd: 'PRD',
    'design-review': 'Design review',
    adr: 'ADR',
    walkthrough: 'Walkthrough',
    quality: 'Quality',
    triage: 'Triage',
    note: 'Note',
  },
  className: value => `kb-kind kb-kind--${value.value}`,
})

extend(PublishState, {
  label: {
    none: 'Not published',
    pending: 'Publishing',
    open: 'Pull request open',
    merged: 'Merged',
    failed: 'Failed',
  },
  className: value => `kb-publish kb-publish--${value.value}`,
  more: {
    badge: badges({
      none: 'outline',
      pending: 'secondary',
      open: 'default',
      merged: 'default',
      failed: 'destructive',
    }),
    description: (value: PublishState) =>
      ({
        none: 'The note is not in git yet.',
        pending: 'The server makes the branch and the pull request.',
        open: 'The pull request is open. The note goes to the site when it merges.',
        merged: 'The pull request merged. The note is in git.',
        failed: 'The publish stopped.',
      })[value.value] ?? '',
  },
})
