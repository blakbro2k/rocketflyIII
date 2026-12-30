#!/usr/bin/env bash
# Run only from integration.sh against its disposable Firefly instance.
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD
[[ ${COMPOSE_PROJECT_NAME:?} == rfqa-${GITHUB_RUN_ID:?} ]]
export UPGRADE_ACCOUNT=${1:?} FIREFLY_BASE_URL=http://firefly:8080
export FIREFLY_API_TOKEN=${FIREFLY_III_ACCESS_TOKEN:?} ROCKETFLY_PORT=18086
export ROCKETFLY_TAG=v0.2.1
umask 077
work=$(mktemp -d)
cp distribution/{compose.yaml,launch.py} "$work/"
cd "$work"
cat >>compose.yaml <<YAML
    name: \${QA_VOLUME}
networks:
  default:
    external: true
    name: ${COMPOSE_PROJECT_NAME}_default
YAML
export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME}-upgrade-${work##*.}"
COMPOSE_PROJECT_NAME=${COMPOSE_PROJECT_NAME,,}
export QA_VOLUME="$COMPOSE_PROJECT_NAME-custom"
original=$QA_VOLUME
restore="$COMPOSE_PROJECT_NAME-restored"
cleanup() {
  docker compose down || true
  docker volume rm "$original" "$restore" || true
  rm -rf -- "$work"
}
trap cleanup EXIT
jq -n '{FIREFLY_BASE_URL:env.FIREFLY_BASE_URL, FIREFLY_API_TOKEN:env.FIREFLY_API_TOKEN,
  ROCKETFLY_PORT:env.ROCKETFLY_PORT, ROCKETFLY_TAG:env.ROCKETFLY_TAG}' >connection.json
verify() {
  local id
  id=$(docker compose ps -q rocketflyiii)
  test "$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' "$id")" = "$QA_VOLUME"
  test "$(docker port "$id" 8080/tcp)" = "127.0.0.1:$ROCKETFLY_PORT"
  docker inspect -f '{{.Config.Image}} {{.Image}}' "$id"
  curl -fsS --retry 40 --retry-delay 1 --retry-all-errors http://127.0.0.1:18086/login -o /dev/null
  python3 launch.py --check-upgrade
  if [[ $1 == seed ]]; then
    SETUP_TOKEN=$(docker exec "$id" java /app/SetupToken.java | awk '{print $NF}')
    echo "::add-mask::$SETUP_TOKEN"
    export SETUP_TOKEN
  else
    unset SETUP_TOKEN
  fi
  (cd "$root" && QA_PHASE="$1" npx playwright test qa/populated-upgrade.spec.cjs --workers=1 --reporter=list)
}
docker compose up -d
verify seed
docker compose stop
cp connection.json saved.json
cp compose.yaml saved.yaml
docker cp -a "$(docker compose ps -aq rocketflyiii):/data/." - >data.tar
python3 launch.py --upgrade v0.2.2
export ROCKETFLY_TAG=v0.2.2
jq -e '.ROCKETFLY_TAG == env.ROCKETFLY_TAG' connection.json
verify upgraded
docker compose restart
verify restarted
docker compose down
cp saved.json connection.json
cp saved.yaml compose.yaml
export QA_VOLUME=$restore ROCKETFLY_TAG=v0.2.1
docker compose create
docker cp -a - "$(docker compose ps -aq rocketflyiii):/data/" <data.tar
docker compose start
verify restored
