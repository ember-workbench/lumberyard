# Comments

## Write a comment

1. Open a page.
2. Select text on the page.
3. Click **Comment**.
4. Write the comment, then send it.

The thread shows in the margin of the page, and the text has a highlight. The margin also shows
who reads the page, and who types.

## Threads

A thread has the state `open`, `resolved` or `outdated`. A person can change and delete only
their own comments. An editor can resolve a thread and open it again. A delete keeps the record,
with an empty body and `deleted: true`.

The route `/<slug>/comments` shows the open threads of all the pages of the team in a table.

## Live and offline

The comments of a page are in the Dovetail room `page:<page id>`. Each reader of the page is a
member of the room, so each change shows at once in each browser.

With no network, a new comment waits in a queue, and the sidebar counts it. The app
sends it when the network is back.

## The records

| Record           | Attributes                                                         |
| ---------------- | ------------------------------------------------------------------ |
| `comment-thread` | `page`, `anchor`, `state`, `anchorLost`, `createdAt`, `resolvedAt` |
| `comment`        | `body` (1 to 10000 characters), `createdAt`, `editedAt`, `deleted` |

The server sets the author and the times of each record. `contract/openapi.json` has the full
types.
