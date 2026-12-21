FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS build

ARG TAPTIME_VERSION
ARG VITE_TAPTIME_SUPABASE_URL
ARG VITE_TAPTIME_SUPABASE_PUBLISHABLE_KEY
ENV VITE_TAPTIME_SUPABASE_URL=$VITE_TAPTIME_SUPABASE_URL
ENV VITE_TAPTIME_SUPABASE_PUBLISHABLE_KEY=$VITE_TAPTIME_SUPABASE_PUBLISHABLE_KEY
RUN test -n "$TAPTIME_VERSION" \
    || { printf 'TAPTIME_VERSION is required.\n' >&2; exit 1; }; \
  test -n "$VITE_TAPTIME_SUPABASE_URL" \
    || { printf 'VITE_TAPTIME_SUPABASE_URL is required.\n' >&2; exit 1; }; \
  test -n "$VITE_TAPTIME_SUPABASE_PUBLISHABLE_KEY" \
    || { printf 'VITE_TAPTIME_SUPABASE_PUBLISHABLE_KEY is required.\n' >&2; exit 1; }

WORKDIR /app
COPY . .

RUN npm ci
RUN npm run build:contracts \
  && npm run build --workspace=@taptime/operator-web -- --base="/releases/$TAPTIME_VERSION/"
RUN printf '%s\n' "$TAPTIME_VERSION" > /app/apps/operator-web/dist/version.txt

FROM scratch

COPY --from=build /app/apps/operator-web/dist /operator-web

CMD ["/operator-web"]
