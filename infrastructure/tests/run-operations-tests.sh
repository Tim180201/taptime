#!/usr/bin/env bash
set -euo pipefail

docker pull node:24.24.0-bookworm-slim
bash infrastructure/tests/taptime-deploy.test
bash infrastructure/tests/taptime-deploy-hardening.test
bash infrastructure/tests/taptime-caddy-recovery.test
bash infrastructure/tests/taptime-landing-deploy.test
bash infrastructure/tests/taptime-status.test
bash infrastructure/tests/taptime-admin-web-image.test
bash infrastructure/tests/taptime-operator-web-image.test
bash infrastructure/tests/taptime-operator-deploy.test
bash infrastructure/tests/taptime-restore-verify.test
bash infrastructure/tests/taptime-restore-retention.test
bash infrastructure/tests/taptime-restore-activate.test
bash infrastructure/tests/taptime-wal-archiver.test
bash infrastructure/tests/taptime-operator-tools.test
bash infrastructure/tests/taptime-runtime-rotate.test
bash infrastructure/tests/taptime-sun-keys.test
bash infrastructure/tests/taptime-setting.test
bash infrastructure/tests/taptime-operations-install.test
bash infrastructure/tests/taptime-bootstrap.test
bash infrastructure/tests/taptime-backup-workspace.test
node --test infrastructure/tests/taptime-backup-contract.test.mjs
bash infrastructure/tests/taptime-backup.test
bash infrastructure/monitoring/tests/taptime-monitor.test
bash infrastructure/monitoring/tests/server-errors.test
