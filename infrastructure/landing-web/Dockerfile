FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS build
ARG TAPTIME_VERSION
RUN printf '%s\n' "$TAPTIME_VERSION" | grep -Eq '^[0-9a-f]{7}$'
WORKDIR /app
COPY . .
RUN npm ci
RUN npm run build --workspace=@taptime/landing-web -- --base="/releases/$TAPTIME_VERSION/" \
  && printf '%s\n' "$TAPTIME_VERSION" > apps/landing-web/dist/version.txt
FROM scratch
COPY --from=build /app/apps/landing-web/dist /landing-web
CMD ["/landing-web"]
