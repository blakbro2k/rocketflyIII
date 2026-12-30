#!/usr/bin/env bash
# Run after the importer test, using its built image but no shared volumes or credentials.
set -euo pipefail
cd "$(dirname "$0")/.."
export RECOVERY_IMAGE
RECOVERY_IMAGE=$(docker inspect --format '{{.Config.Image}}' "$(docker compose -f qa/compose.yaml ps -q rocketfly)")
unset FIREFLY_III_ACCESS_TOKEN APP_KEY SETUP_TOKEN
export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:?}-mail"
export COMPOSE_FILE=qa/recovery.yaml
export RECOVERY_TLS
RECOVERY_TLS=$(mktemp -d)
cleanup() {
  docker compose down -v --remove-orphans || true
  rm -rf -- "$RECOVERY_TLS"
}
trap cleanup EXIT
openssl req -newkey rsa:2048 -nodes -x509 -days 1 -subj /CN=inbox \
  -addext 'subjectAltName=DNS:inbox,IP:127.0.0.1' \
  -keyout "$RECOVERY_TLS/test.key" -out "$RECOVERY_TLS/test.crt" 2>/dev/null
openssl pkcs12 -export -inkey "$RECOVERY_TLS/test.key" -in "$RECOVERY_TLS/test.crt" \
  -out "$RECOVERY_TLS/server.p12" -passout pass:disposable
keytool -importcert -noprompt -alias inbox -file "$RECOVERY_TLS/test.crt" \
  -keystore "$RECOVERY_TLS/trust.p12" -storepass disposable
# Bind individual files from a private directory so the unprivileged containers can read them.
chmod 644 "$RECOVERY_TLS"/*
docker compose up -d inbox
curl -fsS --retry 30 --retry-all-errors --retry-delay 1 http://127.0.0.1:18085/api/v1/messages -o /dev/null
docker compose up -d recovery
curl --cacert "$RECOVERY_TLS/test.crt" -fsS --retry 45 --retry-all-errors --retry-delay 2 \
  https://127.0.0.1:18084/login -o /dev/null
SETUP_TOKEN=$(docker compose exec -T recovery java /app/SetupToken.java | awk '{print $NF}')
echo "::add-mask::$SETUP_TOKEN"
export SETUP_TOKEN
npx playwright test qa/recovery.spec.cjs --workers=1 --reporter=list
