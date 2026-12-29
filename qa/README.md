# Testing Rocketfly III

Use synthetic statements and disposable profiles. No VPS, personal access token or bank export is required.

From the repository root, run these checks in Git Bash or Bash with Node 24 and Java 21.

```sh
node --experimental-test-coverage --test scripts/test-*.mjs
sh mvnw -B test
python3 -m unittest discover -s distribution -p test_launch.py -v
```

## Review a pull request

Open the PR checks in GitHub. Docker distribution runs the Node, launcher and Java suites, then starts a disposable Rocketfly III installation. Chromium signs in, previews a synthetic statement at desktop and phone widths, resolves the opposing account and checks both downloaded files. The fixture supplies Firefly responses. The Java live tests require an explicitly configured external instance and are skipped here.

Read Node coverage in the log and download the JaCoCo and SpotBugs artifacts from the run summary. Review new findings against the changed code. Coverage and static findings are advisory. Failed tests, broken analysis and missing required reports need investigation before release.

## Extended QA

Changes to QA, the exporter and Maven configuration trigger additional checks. After merging to the default branch, the importer runs nightly and PIT runs on Sundays. Use workflow dispatch for an extra run. Reports expire after seven days.

- For importer failures, check container startup, API authentication, importer output and journal assertions in that order. The job creates an isolated Compose project and discards its volumes on exit. Never point it at an existing installation.
- For mutation failures, open the PIT report for BalanceCheck. Review each surviving mutation and add an assertion for any meaningful change to the result. Equivalent changes may survive.
- For a browser failure, inspect the first failing locator and the synthetic server log. Reproduce at the indicated viewport before changing expectations.

The currency tests exercise current display preferences and exact exports. Firefly-defined precision and symbols remain tracked in #69.

## Release regression gates

- **#114:** `real-import.spec.cjs` uses the same disposable stack as `integration.sh`.
  It imports actual browser downloads, checks partial standard batches and one missing
  occurrence among three identical purchases, verifies tags and dated balances, submits
  completion concurrently from two sessions, and rejects stale evidence after a ledger change.
- **#115:** `reconciliation.spec.cjs` checks missing, inconsistent and reliable running
  balances, signed and zero manual evidence, the help dialog, mapped posting dates,
  server rejection of blank evidence, and an opening-date correction with a partial cutoff.
- **#113:** the browser suite revokes either account or utility access from a separate
  admin session before downloads, after a CSV download, and during repeat review.
  Denied rechecks clear the preview and download receipts. Restoring access requires a
  fresh page, statement and comparison. Files already downloaded remain on the user's computer.

Run these checks through the existing Docker distribution and Extended QA workflows.
The real-import test is invoked by `integration.sh`, not by the fixture-backed browser command.
No production connection, statement or workflow change is required.
