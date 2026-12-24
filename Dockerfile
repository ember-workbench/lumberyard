# The Lumberyard image (ADR-0008, PRD Storage and Hosting Modes FR-3): the server and the built
# app, for a team that runs Lumberyard on its own infra. The server runs the migrations at start.
#
#   docker build -t lumberyard .
#   docker run -p 8787:8787 -e DATABASE_URL=… -e KB_SECRET=… -e KB_INDEX=… lumberyard
#
# The guide page "Docker" lists each setting. e2e/docker.mjs tests the image.

FROM node:24-slim AS build
WORKDIR /repo
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
# Benchdog Observe in the browser: the RUM endpoint and the release of the build. Railway gives
# its variables to the build as these arguments. KB_RUM_ENDPOINT= (empty) turns RUM off.
ARG KB_RUM_ENDPOINT
ARG KB_RELEASE
ARG RAILWAY_GIT_COMMIT_SHA
RUN pnpm build:app
# The server and its production dependencies only, in /out.
RUN pnpm --filter lumberyard-server deploy --prod --legacy /out

FROM node:24-slim
ENV NODE_ENV=production \
    PORT=8787 \
    KB_APP_DIST=/srv/app/dist
WORKDIR /srv/server
COPY --from=build --chown=node:node /out /srv/server
COPY --from=build --chown=node:node /repo/app/dist /srv/app/dist
USER node
EXPOSE 8787
CMD ["node", "src/main.ts"]
