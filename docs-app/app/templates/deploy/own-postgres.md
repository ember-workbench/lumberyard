# Bring your own Postgres

An owner of a hosted tenant can link the Postgres of the team (ADR-0008). Your team then pays for
the database, and the data that people write is in it. The server stays hosted.

## Before you start

- You are an owner of the tenant.
- The hosted deploy has `KB_DATABASE_KEY`. Without it, the server answers 503.
- The database is on the public internet. The server refuses a local or private host.
- The database user can make tables and roles. The server runs its migrations on the database.

## Link the database by URL

1. Open the team menu, then **Storage**. The item is there for an owner, with the flag
   `lumberyard.storage-modes` on.

   ![The team menu of an owner, with the Storage item](../screens/storage/team-menu.png)

2. Under **Database**, choose **Postgres URL**.
3. In **Database URL**, paste the URL, for example
   `postgres://user:password@db.example.com:5432/lumberyard?sslmode=require`.

   ![The Storage dialog with Postgres URL chosen and a URL in the field](../screens/storage/postgres-url.png)

4. Click **Save**.

The server checks that it can connect. Then it moves the data of the tenant to the database. While
the data moves, the tenant can only read, and the dialog says so.

![The Storage dialog while the data moves](../screens/storage/moving.png)

When the move is done, the dialog says that the team uses its own Postgres.

![The Storage dialog after the move](../screens/storage/linked.png)

The dialog uses the API of the server. An owner can also call it:

```http
PUT /api/orgs/<org>/storage/database
content-type: application/json

{"provider": "url", "url": "postgres://user:password@db.example.com:5432/lumberyard"}
```

The answer is `202`. `GET /api/orgs/<org>/storage` gives the state: `copying`, `linked` or
`failed`.

## Link with Neon or Supabase

The Neon and Supabase logins come with work items WI-12 and WI-13. With a login, you pick a
project and copy no password. Until then, copy the pooled URL from the console of the provider and
link it by URL. In the dialog, Neon and Supabase show as **Coming soon**.

## Go back to the hosted database

Choose **Hosted** in the dialog and click **Save**, or send `{"provider": "hosted"}`. The server moves the data back
to the shared database, and removes the link.

## What stays in the shared database

The tenant, its members, its repos, the cache of its pages, its tokens, the notifications and the
users stay in the shared database. The server keeps the URL sealed with `KB_DATABASE_KEY`, and never
sends it to a browser.

When the deploy gets a new `KB_DATABASE_KEY`, the server cannot read the URL any more, and the
comments and the notes of the team stop. An owner must save the same URL again. Do this before you
change to a different database, because the server cannot move the rows without the old URL.
