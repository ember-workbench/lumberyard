# Feature flags

The flags come from Benchdog. `KB_FLAGS` is a Benchdog flag set: a path to a JSON file, or the
JSON. The groups `editors` and `signed-in` are available.

## The flags of the app

`GET /api/flags` gives the flags of the current user, for example
`{ "kb.comments": true, "kb.editing": false }`.

| Flag             | When it is off                                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------------------------- |
| `kb.comments`    | The pages have no comments, the sidebar has no Comments link, and `/comments` says that the comments are off. |
| `kb.editing`     | The sidebar has no Notes link, and `/notes` says that the notes are off.                                      |
| `kb.team-livery` | The app and the pages have the Lumberyard livery, and the team menu has no Team livery item.                  |

## The flag of the installs

The flag `lumberyard.installs` lets only the accounts of a list install the GitHub App. Its actor
id is the login of the account in lower case, so `gates.actors` lists the logins.

- An install event of an account that the flag does not let install makes no tenant. It gets
  `{ "status": "refused" }`.
- An account with a tenant can always install again.
- With no flag `lumberyard.installs` in `KB_FLAGS`, each account can install.

Send `SIGHUP` to the server to load the flags again at once.
