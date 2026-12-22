#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
export APP_KEY=$(openssl rand -hex 16)
export COMPOSE_PROJECT_NAME="rfqa-${GITHUB_RUN_ID:?}"
trap 'docker compose down -v --remove-orphans' EXIT
docker compose up -d firefly
api=http://127.0.0.1:18082/api/v1
curl -fsS --retry 60 --retry-delay 3 --retry-all-errors "http://127.0.0.1:18082/login" -o /dev/null || exit 1
docker compose exec -T firefly php artisan passport:client --personal --provider=users --name=qa --no-interaction >/dev/null
token=$(docker compose exec -T firefly php -r '
require "vendor/autoload.php";
$app = require "bootstrap/app.php";
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
$user = FireflyIII\User::create(["email"=>"fixture@example.org", "password"=>bcrypt(bin2hex(random_bytes(24)))]);
echo $user->createToken("qa")->accessToken;
')
echo "::add-mask::$token"
export FIREFLY_III_ACCESS_TOKEN="$token"
request() {
  curl -fsS -H "Authorization: Bearer $token" -H "Accept: application/json" "$@"
}
id=$(request "$api/accounts" -d 'name=Checking&type=asset&account_role=defaultAsset&currency_code=USD' | jq -er .data.id)
mkdir fixture
node export.mjs "$id"
docker compose run --rm --no-deps -e FIREFLY_III_ACCESS_TOKEN --entrypoint php importer artisan importer:import /import/test.json /import/test.csv
request "$api/accounts/$id/transactions" | jq -e '
  [.data[].attributes.transactions[]] | length == 1 and
  .[0].description == "Shop" and .[0].type == "withdrawal" and
  (.[0].amount | tonumber) == 10 and (.[0].tags | index("Audit-Test")) != null'
