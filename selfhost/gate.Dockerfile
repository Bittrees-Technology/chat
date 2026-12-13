# Build dependencies separately; package managers and shell tools do not ship.
FROM node:24.22.1-trixie-slim@sha256:43b9ba1142b8dcf33fa8f922ca1be85714adc444e0586c7cf7726daaeabc1bea AS dependencies
WORKDIR /app
COPY selfhost/gate.package.json ./package.json
COPY selfhost/gate.package-lock.json ./package-lock.json
RUN npm ci --omit=dev --no-fund && npm audit --omit=dev --audit-level=moderate
COPY packages/core /gate-source/packages/core
COPY server/room-join.js server/server-utils.js server/ops-utils.js server/gate-client.js server/gate-resume-config.js server/gate-storage.js server/gate-config.js server/gate-queue.js server/gate-membership.js server/gate-membership-worker.js server/native-origins.js server/gate-health.js server/gate-role-authority.js /gate-source/server/
COPY selfhost/gate-server.mjs selfhost/gate-snapshot.mjs selfhost/register-gate-once.mjs /gate-source/selfhost/
RUN chmod -R u=rwX,go=rX /gate-source
RUN install -d -o 65532 -g 65532 -m 0700 /data \
    && install -d -o 65532 -g 65532 -m 0755 /home/nonroot

# Prebuilt Noble runtime images still contain vulnerable glibc. Recreate only
# their established library slices using pinned Canonical tooling and definitions.
FROM node:24.22.1-trixie-slim@sha256:43b9ba1142b8dcf33fa8f922ca1be85714adc444e0586c7cf7726daaeabc1bea AS runtime-rootfs
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates file \
    && rm -rf /var/lib/apt/lists/*
COPY selfhost/build-gate-rootfs.mjs /build-gate-rootfs.mjs
RUN node /build-gate-rootfs.mjs

# No build helpers, shells or package managers enter the deployed image.
FROM scratch
COPY --from=runtime-rootfs /rootfs/ /
# Keep the runtime shell-free and retain the established Node executable path.
COPY --from=dependencies /usr/local/bin/node /nodejs/bin/node
COPY --from=dependencies /usr/local/LICENSE /nodejs/LICENSE
WORKDIR /app
COPY --from=dependencies /app/package.json /app/package-lock.json ./
COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=dependencies --chown=65532:65532 --chmod=0700 /data /data
COPY --from=dependencies --chown=65532:65532 /home/nonroot /home/nonroot
COPY --from=dependencies /gate-source/ ./
ENV GATE_PORT=8788 GATE_BIND_HOST=0.0.0.0 GATE_DATA_DIR=/data NODE_ENV=production PATH=/nodejs/bin HOME=/home/nonroot
EXPOSE 8788
VOLUME ["/data"]
USER 65532:65532
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD ["/nodejs/bin/node", "-e", "fetch('http://127.0.0.1:'+(process.env.GATE_PORT||8788)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
ENTRYPOINT ["/nodejs/bin/node"]
CMD ["selfhost/gate-server.mjs"]
