# Rocketfly III roadmap

Updated December 2026 · [Released features](README.md#available-in-v020) · [Implementation tracker](https://github.com/blakbro2k/rocketflyIII/issues/66)

The first goal is to verify that the ledger agrees with the bank. Once the records are reliable, Rocketfly III can use them to identify recurring costs and eventually help households plan spending and savings.

These are tentative planning windows. Each phase depends on the checks below. Later dates can move as testing uncovers gaps.

| Target window | Priority | What a household should be able to do |
| --- | --- | --- |
| Dec 2026 – Q1 2027 | Account reconciliation | Find missing transactions, prepare an import and verify its results. |
| Q1 2027, after verification | Production rollout | Restore a verified ledger and use it for daily household budgeting. |
| Q2 2027 | Subscription discovery | Find recurring charges and see the payments behind each suggestion. |
| Q3 2027 | Spending and income patterns | Compare spending with recent history and identify upcoming commitments. |
| Q4 2027 | Payday View | Estimate what remains available through the next payday. |
| 2028 onward | Piggy Banks and savings recommendations | Compare possible contributions across eligible accounts and savings goals. |

## 1. Finish account reconciliation

Statement selection, CSV preview and comparison are on the development branch. The [first export](https://github.com/blakbro2k/rocketflyIII/pull/82) is under review. Remaining work follows the user through one audit.

1. **Review the differences.** Show the evidence for possible matches, allow one-to-one decisions and let users exclude rows. Confirm legitimate repeats against the statement. Keep routine payee mapping out of the comparison step.
2. **Prepare the import.** Show the source lines, audit tag, selected totals and projected balance. Pair each CSV with its importer JSON. Keep duplicate detection enabled for the standard pass.
3. **Verify the result.** Reopen a saved run after a manual import. Read fresh Firefly activity, identify newly matched rows and show any shortfall. Offer a separate repeat pass only for explicitly approved occurrences that are still missing.
4. **Check the balance.** Compare with an independent statement balance for the same currency and date. Explain unresolved differences and incomplete history.

**Acceptance example.** A statement contains two identical purchases. If Firefly contains zero, one or two matching entries, the final number to recover is two, one or zero respectively. Repeating verification against the same ledger must produce the same result.

[Review decisions](https://github.com/blakbro2k/rocketflyIII/issues/59) · [Export](https://github.com/blakbro2k/rocketflyIII/issues/61) · [Balance validation](https://github.com/blakbro2k/rocketflyIII/issues/62) · [Saved runs](https://github.com/blakbro2k/rocketflyIII/issues/78) · [End-to-end tests](https://github.com/blakbro2k/rocketflyIII/issues/63)

## 2. Validate production use

Reconcile each account, check transfers and record any exceptions. Rehearse backup and restoration with the database, uploads and encryption configuration. Confirm balances, account references and permissions after restoration before resuming scheduled imports. Use daily household feedback to prioritize fixes. Keep real statements and credentials out of public issues and fixtures.

## 3. Find recurring costs

Start with six months of authorized payment history. Look for monthly charges from the same merchant in at least three distinct months. Show the dates, amounts and gaps. Filter out transfers, repayments, refunds and existing subscriptions. Test against known subscriptions and frequent everyday purchases before widening the detection rules.

[Subscription suggestions](https://github.com/blakbro2k/rocketflyIII/issues/53)

## 4. Explore spending and Payday View

- **Spending review.** Compare six-month category averages with current budgets. Show which merchants or price changes explain an increase and estimate the effect of a proposed reduction.
- **Recurring income and bills.** Identify pay schedules and upcoming obligations across permitted accounts. Test irregular pay dates, multiple earners and transfers between household accounts.
- **Payday View.** Show how balances, upcoming payments, remaining spending allocations and user-defined reserves affect the amount available before payday. Count each obligation once. Show the assumptions and withhold an estimate when critical history is missing.

## 5. Explore Piggy Bank funding

Start by displaying Firefly III Piggy Bank targets, progress and existing commitments. Then suggest a contribution and a funding account, showing the reserve and expected balance after each proposed allocation. A household saving for a renovation should be able to see why one account has room to contribute while another needs its full balance for bills.

Evaluate fixed contributions and percentages of available surplus first. Target-date projections come later, once forecasts can be checked against actual results. Any future approvals or automated allocations inside Firefly III would require a separate design decision about write access. Rocketfly III currently reads Firefly III data and leaves financial actions to the user.

## Other work

- **Release readiness.** Improve credential storage, recovery, invitations, installation, upgrades, mobile layouts and currency precision alongside feature development. Track these in the [implementation backlog](https://github.com/blakbro2k/rocketflyIII/issues/66).
- **Configuration portability, unscheduled.** Explore subscription and budget exports first, including budget limits and rules. Resolve references when account IDs differ across installations. Also evaluate the [SimpleFIN configuration assistant](https://github.com/blakbro2k/rocketflyIII/issues/71).
- **Later research.** Evaluate a net worth view and explainable financial analysis after account coverage and reporting accuracy have been verified.

## Product boundaries

Subscription cancellation, bill negotiation and credit score monitoring are permanently out of scope. Rocketfly III can surface a recurring charge or a price change for the household to act on. Savings recommendations do not initiate bank transfers.
