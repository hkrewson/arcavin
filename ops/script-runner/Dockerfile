FROM node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS build
WORKDIR /runner
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts

FROM debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979
RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends libstdc++6 libatomic1 \
    && rm -rf /var/lib/apt/lists/* && mkdir /ipc && chown 10001:10001 /ipc
COPY --from=build /usr/local/bin/node /usr/local/bin/node
WORKDIR /runner
COPY --from=build /runner/node_modules ./node_modules
COPY *.mjs ./
USER 10001:10001
ENTRYPOINT ["node","server.mjs"]
