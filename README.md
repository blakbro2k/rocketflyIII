# Rocketfly III

**Track household spending, review subscriptions and spot possible duplicate transfers.**

Rocketfly III is a free, self-hosted, read-only companion for [Firefly III](https://www.firefly-iii.org/). It gives individuals and households a clearer view of their accounts, budgets, subscriptions and potential data inconsistencies without replacing their existing financial management system.

[Download the latest release](https://github.com/blakbro2k/rocketflyIII/releases/latest) · [PC installation and upgrades](distribution/README.md) · [VPS hosting](docs/vps.md) · [Product roadmap](ROADMAP.md)

<p align="center">
  <img src="docs/images/family-budget.svg" alt="Illustrative Rocketfly III budget view with a $1,000 budget, $650 spent and $350 remaining." width="600">
</p>

## Why Rocketfly III?

Firefly III is a transaction-based system of record. Rocketfly III makes that information easier to explore, share and understand. It is designed around three principles:

- **Read first.** Firefly III remains authoritative. Rocketfly III never creates, updates or deletes financial records in Firefly III.
- **Household-friendly.** Share selected accounts and budgets with other members of your household through independent local profiles and roles.
- **Explainable insights.** Show the records and reasoning behind a finding so you can investigate and decide what to do in Firefly III.

## Available in v0.2.0

| Area | What you can do |
| --- | --- |
| Accounts | View asset and liability balances, grouped by account role. Explore monthly activity, daily balance trends, spending, income and transfers. |
| Budgets | Browse monthly budget cards, see spending versus available limits, and inspect the transactions that contributed to a budget. |
| Subscriptions | Review active and inactive subscriptions, payments, estimated amounts and authorized payment history. Admins can see the full subscription definition and expected dates. |
| Transfer Detection | Discover possible transfers recorded as separate withdrawals and deposits. See both original transactions and a visual proposed transfer, with links to account activity and competing suggestions. |
| Profiles and roles | Give each household member their own local login. Control access to accounts and budgets using local role grants, with subscription and utility access scoped to those grants. |
| Display and settings | Select a reporting month, choose currency codes or symbols, and check the running application version from Settings. |

### Currency display

Currency symbols and decimal places come from Firefly III. Choose codes or symbols in Display settings. Refresh after five minutes to pick up changes. If definitions are unavailable, Rocketfly III shows a warning and falls back to currency codes and the available precision. Legacy symbol overrides are ignored. Display rounding never changes import files.

### Transfer Detection

Open **Utilities → Transfer Detection**, choose a date range of up to 366 days and search. Rocketfly III compares authorized asset and liability accounts for equal absolute amounts and currency within a two-day posting window.

Each numbered suggestion shows the original withdrawal and deposit, their account types and descriptions, and the potential transfer between the accounts. Click an original transaction block to open the relevant account and month. Competing suggestions are cross-linked so you can review alternate matches.

Matching amounts and nearby dates are evidence, not confirmation. Review the records before making any corrections manually in Firefly III. Existing transfers are excluded as candidate legs, and possible overlap with existing transfers is flagged.

## Account reconciliation

Open **Utilities → Account Reconciliation** to compare a bank CSV with an authorized asset or liability account. Review unmatched entries, confirm legitimate repeats and check the balance projection. Rocketfly prepares a CSV and matching Firefly III Data Importer JSON for each pass. You control the import.

Keep the audit tab open. Compare again after importing to verify actual balances and transactions. Completed periods appear in reconciliation history and on the Accounts page. Unfinished sessions do not survive a reload.

[Follow the reconciliation guide](docs/reconciliation.md) for date coverage, account mapping, duplicate protection and post-import checks.

## Coming next

### Subscription suggestions

After reconciliation, Rocketfly III will look for regular charges that may be missing from your tracked subscriptions. Each suggestion should show the merchant, typical amount and payment history so you can judge the pattern.

See the [product roadmap](ROADMAP.md) for tentative dates, release criteria and longer-term ideas.

## How it works

Rocketfly III runs alongside an existing Firefly III installation. One installation connects to one Firefly III instance using its API; no direct connection to financial institutions is required.

| Component | Responsibility |
| --- | --- |
| Firefly III | Authoritative accounts, transactions, budgets, subscriptions and financial settings |
| Rocketfly III | Read-only API integration, presentation, detection utilities and local authorization |
| Local profiles database | Rocketfly III users, roles, account/budget grants and preferences |
| Firefly III Data Importer | Execution of bank imports, separately from Rocketfly III |

## Get started

You need an existing Firefly III instance, a Firefly III personal access token, Docker with Compose v2, and Python 3.10 or newer.

1. Download `rocketflyiii-local.zip` from the [latest release](https://github.com/blakbro2k/rocketflyIII/releases/latest).
2. Extract it into a private installation folder. Start Docker Desktop on Windows/macOS, or Docker Engine on Linux.
3. From that folder, run `py -3 launch.py` in Windows PowerShell, `winpty py -3 launch.py` in Windows Git Bash or `python3 launch.py` on macOS/Linux. Accept the default project and version or choose your own. Enter your Firefly III URL, API token and a free local port.
4. Use the one-time setup token printed by the launcher to create your System Admin profile, then sign in at the displayed URL.

See the [PC guide](distribution/README.md) for detailed setup, recovery and upgrades, or the [VPS guide](docs/vps.md) for reverse proxy and HTTPS hosting. Existing users should follow the documented upgrade procedure rather than deleting their profiles volume.

## Privacy and access

- The API token is used by the server to read Firefly III. Keep the installation folder and its `connection.json` private; the current launcher stores that token in the file.
- The System Admin can manage local profiles and roles. Standard profiles see only the resources allowed by their current grants; a budget grant alone does not authorize subscription access.
- Rocketfly III's local database and profile permissions are separate from Firefly III. Back up the local profiles volume and configuration before upgrading.
- The default Docker installation binds to localhost. Follow the VPS guidance before making it remotely accessible.

## Development and contributions

See [CONTRIBUTING.md](CONTRIBUTING.md) for development setup, issue reporting and pull request guidelines.

Licensed under the [GNU General Public License v3.0](LICENSE).
