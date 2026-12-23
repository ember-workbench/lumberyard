# Docker

Run Lumberyard on your own infra from the Docker image (ADR-0008). Your team pays for the server and
the database, and no data goes to the hosted deploy.

## Before you start

You need:

- A host with Docker.
- A Postgres database.
- A GitHub App of your own. See [GitHub App](github-app.md).
- The URL of the `index.json` of your Skillsaw knowledge base.

## Start the server

1. Make a secret of 32 characters or more:

   ```bash
   openssl rand -base64 48
   ```

2. Start the image:

   ```bash
   docker run -d --name lumberyard -p 8787:8787 \
     -e DATABASE_URL='postgres://user:password@db.example.com:5432/lumberyard' \
     -e KB_SECRET='<the secret of step 1>' \
     -e KB_PUBLIC_URL='https://kb.example.com' \
     -e KB_INDEX='https://example.com/docs/index.json' \
     -e KB_RECORD='postgres' \
     -e GITHUB_APP_ID='<id>' \
     -e GITHUB_APP_PRIVATE_KEY='<private key>' \
     -e GITHUB_APP_WEBHOOK_SECRET='<webhook secret>' \
     -e GITHUB_CLIENT_ID='<client id>' \
     -e GITHUB_CLIENT_SECRET='<client secret>' \
     ghcr.io/ember-workbench/lumberyard:latest
   ```

3. Open `KB_PUBLIC_URL` and sign in.

The server makes and updates its tables at the start. Without `DATABASE_URL`, the container stops
with exit code 1.

## The image

| Item          | Value                                                               |
| ------------- | ------------------------------------------------------------------- |
| Image         | `ghcr.io/ember-workbench/lumberyard`, with the version and `latest` |
| Port          | `8787`                                                              |
| User          | `node` (a user with no root rights)                                 |
| Smallest host | 1 CPU and 512 MB of memory                                          |

[Config and secrets](config.md) lists each variable. On your own deploy, set `KB_FLAGS` for the
flags: hosted Benchdog is for the hosted deploy only.

## Upgrade

1. Read the release notes. A release with a migration says so.
2. Pull the new image.
3. Start a new container of it on the same database.

The server runs each new migration one time at the start. Your data stays.
