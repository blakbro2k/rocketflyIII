#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
export APP_KEY=$(openssl rand -hex 16)
export COMPOSE_PROJECT_NAME="rfqa-${GITHUB_RUN_ID:?}"
qa_dir=$PWD
trap 'docker compose -f "$qa_dir/compose.yaml" down -v --remove-orphans' EXIT
docker compose up -d firefly
api=http://127.0.0.1:18082/api/v1
curl -fsS --retry 60 --retry-delay 3 --retry-all-errors "http://127.0.0.1:18082/login" -o /dev/null || exit 1
docker compose exec -T firefly php artisan passport:client --personal --provider=users --name=qa --no-interaction >/dev/null
token=$(docker compose exec -T firefly php -r '
require "vendor/autoload.php";
$app = require "bootstrap/app.php";
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
$user = FireflyIII\User::create(["email"=>"fixture@example.org", "password"=>bcrypt(bin2hex(random_bytes(24)))]);
event(new FireflyIII\Events\Security\System\NewUserRegistered(new FireflyIII\Notifications\Notifiables\OwnerNotifiable(), $user));
$user->refresh();
auth()->setUser($user);
$currencies = app(FireflyIII\Repositories\Currency\CurrencyRepositoryInterface::class);
$usd = $currencies->findByCode("USD");
$currencies->enable($usd);
$currencies->makePrimary($usd);
echo PHP_EOL . $user->createToken("qa")->accessToken;
' | grep -E "^eyJ[[:alnum:]_.-]+$")
echo "::add-mask::$token"
export FIREFLY_III_ACCESS_TOKEN="$token"
request() {
  curl -fsS -H "Authorization: Bearer $token" -H "Accept: application/json" "$@" || {
    docker compose logs --tail 80 firefly | grep -E 'ERROR|Exception' | cut -c1-220 >&2
    return 1
  }
}
id=$(request "$api/accounts" -d 'name=Checking&type=asset&account_role=defaultAsset&currency_code=USD' | jq -er .data.id)
mkdir -p fixture
node export.mjs "$id"
for batch in standard verified; do
  docker compose run --rm --no-deps -e FIREFLY_III_ACCESS_TOKEN --entrypoint php importer \
    artisan importer:import "/import/$batch.json" "/import/$batch.csv"
  expected='[["Shop",10]]'
  balance=-10
  if [[ $batch == verified ]]; then
    expected='[["Cafe",2.5],["Cafe",2.5],["Shop",10]]'
    balance=-15
  fi
  request "$api/accounts/$id/transactions" | jq -e --argjson expected "$expected" '
    [.data[].attributes.transactions[]] |
    all(.type == "withdrawal" and (.tags | index("Audit-Test")) != null) and
    (map([.description, (.amount | tonumber)]) | sort) == $expected'
  request "$api/accounts/$id?date=2025-01-31" | jq -e --argjson expected "$balance" \
    '(.data.attributes.current_balance | tonumber) == $expected'
done

# Join browser exports to this same isolated importer and database (#114).
docker compose up -d --build rocketfly
curl -fsS --retry 40 --retry-delay 2 --retry-all-errors http://127.0.0.1:18083/login -o /dev/null
SETUP_TOKEN=$(docker compose exec -T rocketfly java /app/SetupToken.java | awk '{print $NF}')
echo "::add-mask::$SETUP_TOKEN"
export SETUP_TOKEN
cd ..
npm install --no-save --ignore-scripts @playwright/test@1.57.0
# Keep the pinned Playwright browser/dependency target stable as ubuntu-latest advances.
export PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=ubuntu24.04-x64
npx playwright install --with-deps chromium
npx playwright test qa/real-import.spec.cjs --workers=1 --reporter=list
bash qa/upgrade-preflight.sh
bash qa/populated-upgrade.sh "$id"
bash qa/recovery.sh
