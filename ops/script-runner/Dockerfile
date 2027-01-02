FROM node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS build
WORKDIR /runner
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts && mkdir /ipc

# Node 26 needs libatomic. Preserve its package record for image scanners.
FROM debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979 AS atomic
RUN apt-get update && apt-get install -y --no-install-recommends libatomic1 \
    && cp -L /usr/lib/*/libatomic.so.1 /libatomic.so.1 \
    && dpkg-query -s libatomic1 > /libatomic1

FROM gcr.io/distroless/cc-debian13:nonroot@sha256:147226966a55b5d45e282d5c504872f2b0abcc2ef2a3a7eba44f8e175f872bdd
COPY --from=atomic /libatomic.so.1 /usr/lib/libatomic.so.1
COPY --from=atomic /libatomic1 /var/lib/dpkg/status.d/libatomic1
COPY --from=atomic /usr/share/doc/libatomic1/copyright /usr/share/doc/libatomic1/copyright
COPY --from=build --chown=10001:10001 /ipc /ipc
COPY --from=build /usr/local/bin/node /usr/local/bin/node
WORKDIR /runner
COPY --from=build /runner/node_modules ./node_modules
COPY *.mjs ./
USER 10001:10001
ENTRYPOINT ["/usr/local/bin/node","server.mjs"]
# The guest has an empty environment, including no library path overrides.
RUN ["/usr/local/bin/node", "-e", "require('node:child_process').execFileSync(process.execPath, ['--version'], {env: {}})"]
