# Notifications

The server sends a notification to the `user:<user id>` room of a person, with Dovetail. The app
shows the notifications in the inbox: the Inbox link of the sidebar with the unread count, and a panel.
A new notification also shows as a toast.

| Event                       | Verb        | To                                               |
| --------------------------- | ----------- | ------------------------------------------------ |
| A new thread on a page      | `commented` | The owner of the page (through `people.json`)    |
| A reply                     | `replied`   | The author of each earlier comment of the thread |
| A resolve                   | `resolved`  | The author of the thread                         |
| A `comment-event` on a note | its kind    | The owner of the note and the earlier authors    |

Nobody gets a notification about their own action.

## The owners of the pages

A Skillsaw page names its owner by name, for example `Joe Gaudet`. `people.json` (the path in
`KB_PEOPLE`) changes these names to GitHub logins:

```json
{ "Joe Gaudet": "joegaudet" }
```

An installed tenant has no `people.json` yet, so the owner of a page of an installed tenant gets
no notification about a new thread.

## The attributes

Each notification has `actorName`, `actorLogin`, `org` (the slug of the tenant) and `tenant`
(its id). A notification about a page also has `page` and `title`, and a comment notification
has an `excerpt` of at most 140 characters. The link of a notification in the app starts with
its `org`.
