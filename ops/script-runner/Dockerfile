FROM node:24.22.1-bookworm-slim@sha256:be8204d4bd327363357f532187b752ff62759c31bedf98e9e18fc08c9cbd605c AS build
WORKDIR /runner
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts

FROM debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979
RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends libstdc++6 \
    && rm -rf /var/lib/apt/lists/* && mkdir /ipc && chown 10001:10001 /ipc
COPY --from=build /usr/local/bin/node /usr/local/bin/node
WORKDIR /runner
COPY --from=build /runner/node_modules ./node_modules
COPY *.mjs ./
USER 10001:10001
ENTRYPOINT ["node","server.mjs"]
