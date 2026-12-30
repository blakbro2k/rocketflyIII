#!/usr/bin/env bash
# Disposable Linux rehearsal. Reuse the locally built QA image, never the operator's project.
set -euo pipefail
cd "$(dirname "$0")/.."
image=$(docker inspect --format '{{.Config.Image}}' "$(docker compose -f qa/compose.yaml ps -q rocketfly)")
unset FIREFLY_III_ACCESS_TOKEN APP_KEY SETUP_TOKEN
export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:?}-preflight"
work=$(mktemp -d)
cp distribution/{compose.yaml,launch.py} "$work/"
cd "$work"
export FIREFLY_BASE_URL=http://fixture.invalid FIREFLY_API_TOKEN=synthetic-preflight-only ROCKETFLY_PORT=18085
volume="${COMPOSE_PROJECT_NAME}-custom"
restore="${COMPOSE_PROJECT_NAME}-restored"
sed -i "s|^    image:.*|    image: $image|" compose.yaml
cp compose.yaml stock.yaml
printf '    name: %s\n' "$volume" >> compose.yaml
cp compose.yaml original.yaml
printf '{"FIREFLY_BASE_URL":"%s","FIREFLY_API_TOKEN":"%s","ROCKETFLY_PORT":"%s"}\n' \
  "$FIREFLY_BASE_URL" "$FIREFLY_API_TOKEN" "$ROCKETFLY_PORT" >connection.json
cp connection.json saved.json
cleanup() {
  cp original.yaml compose.yaml
  docker compose down -v || true
  docker rm -f "$restore" >/dev/null 2>&1 || true
  docker volume rm "$restore" >/dev/null 2>&1 || true
  rm -rf -- "$work"
}
trap cleanup EXIT
docker compose up -d --pull never
id=$(docker compose ps -q rocketflyiii)
docker exec "$id" sh -c 'echo fixture > /data/preflight-marker'
python3 launch.py --check-upgrade >result
grep -F "$volume" result
reject() {
  if python3 launch.py "$@" >result 2>&1; then exit 1; fi
  if grep -q 'synthetic-preflight-only' result; then exit 1; fi
  test "$(docker compose ps -q rocketflyiii)" = "$id"
}
cp stock.yaml compose.yaml
reject --upgrade v0.0.0
grep -q 'Storage mismatch' result
cmp connection.json saved.json
cp original.yaml compose.yaml
sed -i 's/18085/18086/' connection.json
reject --check-upgrade
grep -q 'Port mismatch' result
sed 's/synthetic-preflight-only/changed/' saved.json >connection.json
reject --check-upgrade
grep -q 'Firefly connection differs' result
cp saved.json connection.json
docker stop "$id"
python3 launch.py --check-upgrade
docker cp -a "$id:/data/." - > data.tar
docker volume create "$restore"
docker create --name "$restore" -v "$restore:/data" "$image"
docker cp -a - "$restore:/data/" < data.tar
docker run --rm -v "$restore:/data" --entrypoint sh "$image" -c \
  'test "$(cat /data/preflight-marker)" = fixture && test -w /data/preflight-marker'
