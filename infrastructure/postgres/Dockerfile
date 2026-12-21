FROM postgres:17.12-bookworm@sha256:b05ed042e6779f57c6a9b67eb475035c254a7ac8b6dfb1280491aa5bd83da3b8

COPY apps/backend-schema/migrations /taptime-migrations
COPY infrastructure/postgres/init-database.sh /docker-entrypoint-initdb.d/00-taptime-migrations.sh
COPY infrastructure/postgres/local-runtime-logins.sql /docker-entrypoint-initdb.d/01-taptime-local-runtime-logins.sql

RUN chmod 0555 /docker-entrypoint-initdb.d/00-taptime-migrations.sh \
  && chmod 0444 /docker-entrypoint-initdb.d/01-taptime-local-runtime-logins.sql \
  && chmod 0444 /taptime-migrations/*.sql
