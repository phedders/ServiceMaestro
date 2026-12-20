FROM node:24-trixie AS build
WORKDIR /app

ARG SM_BUILD_COMMIT=""
ARG SM_BUILD_REF=""
ARG SM_BUILD_BRANCH=""
ARG SM_BUILD_TIME=""
ENV SM_BUILD_COMMIT=$SM_BUILD_COMMIT \
    SM_BUILD_REF=$SM_BUILD_REF \
    SM_BUILD_BRANCH=$SM_BUILD_BRANCH \
    SM_BUILD_TIME=$SM_BUILD_TIME

COPY package.json package-lock.json tsconfig.base.json ./
COPY tools ./tools
COPY packages ./packages
RUN npm ci
RUN npm run build
RUN npm prune --omit=dev

FROM node:24-trixie-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends tini ca-certificates tzdata git git-lfs openssh-client openssl ffmpeg \
  && rm -rf /var/lib/apt/lists/* \
  && groupadd -g 10001 sm \
  && useradd -u 10001 -g sm -M -s /usr/sbin/nologin sm

WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/build-info.json ./build-info.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/shared ./packages/shared
COPY --from=build /app/packages/server ./packages/server
COPY --from=build /app/packages/control/dist ./packages/control/dist
COPY --from=build /app/packages/display ./packages/display

ENV NODE_ENV=production \
    SM_HOST=0.0.0.0 \
    SM_PORT=8080 \
    SM_DISPLAY_PORT=8081 \
    SM_DATA_DIR=/data \
    SM_IMAGES_DIR=/library/images

RUN mkdir -p /data /library/images && chown 10001:10001 /data /library/images
USER 10001:10001
EXPOSE 8080 8081 8082
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "const secure=!['0','false','no','off'].includes(String(process.env.SM_SSL_ENABLED??'true').toLowerCase()); process.env.NODE_TLS_REJECT_UNAUTHORIZED='0'; fetch((secure?'https':'http')+'://127.0.0.1:'+(process.env.SM_PORT||'8080')+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "packages/server/dist/index.js"]
