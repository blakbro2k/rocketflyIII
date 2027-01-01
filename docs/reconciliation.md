# Reconcile an asset or liability account

Choose **Entire account history** to start on the Firefly opening date, or **Specific date range** to check a window. Calculated balances start from Firefly and apply statement rows oldest first, preserving file order within a day. They do not independently verify the statement.

Rocketfly III compares one bank CSV with Firefly III and prepares files for manual import. Firefly III remains the system of record. Only the separate Data Importer writes transactions. You need the reconciliation permission and access to the selected asset or liability account.

For mortgages and other liabilities, map the posted CSV amounts using the selected account’s Firefly balance direction: incoming amounts are positive and outgoing amounts are negative. For example, a payment into a mortgage account increases its signed Firefly balance (reduces the outstanding debt). For a liability with no opening date, choose a specific date range and use signed balances on the same basis; Rocketfly does not split payments into principal, interest, or escrow. Explicitly choose the existing opposing account for transfers. Importer files for asset/liability transfers use the actual source account ID and a source-relative amount, so an incoming payment can appear as a negative amount from the paying account in the exported CSV. The preview retains the original account-relative amount.

## 1. Choose the dates and check the CSV

1. Open **Utilities → Account Reconciliation**. Select the account and inclusive start and end dates. If Firefly’s initial balance represents the close of a day, start the following day. Otherwise review the initial entry before keeping the dates.
2. Upload a CSV of posted transactions, excluding pending items. Set the delimiter and date format. Map a date, description and either a signed amount or separate debit and credit columns. A mapped posting date takes precedence when present. Reverse the sign only if the bank uses positive amounts for spending.
3. Check source lines, account, currency, total inflows and outflows. Correct errors before comparing. Rocketfly treats every mapped amount as account currency for matching, balances and export. If selected rows list other currencies, check the original values before downloading. Confirm that any exchange conversions are already correct. Rocketfly does not convert amounts. Use **Review reconciliation status** to compare Firefly balances, the calculated closing balance and the expected closing balance. Out-of-range rows are excluded. Keep genuine repeated purchases in the statement. If a row is a duplicate introduced by the export, correct the CSV and preview again.
4. Rocketfly reviews every selected date, including days before the first bank transaction and after the last. Check that your CSV covers the full period. For a valid file with no transactions in range, enter the closing bank balance, including **0.00** when applicable. Correct unreadable or invalid rows before comparing.

**Balance verification** ends on the posted balance date. A consistent running balance can supply that date and amount. Otherwise, **Balance as of** defaults to the audit end date. Enter your **Closing bank balance** for that day, excluding pending transactions. Change the date if your bank shows a different closing date. The date must fall within the selected period and cover all included transactions. Rocketfly adds a single Firefly opening-balance entry to the prior day's balance when the recorded opening date is the first audit day. Other first-day transactions still need matching. The bank opening amount is inferred from the supplied rows and closing balance. A partial CSV can make this estimate inaccurate. The projection includes only selected imports through the balance date. Verify omitted activity before changing any balance. Later unmatched Firefly entries remain visible for review. History and account badges cover only the verified dates. To verify through the selected end date, enter the closing bank balance for that day and compare again.

## 2. Review the comparison

Choose **Compare with Firefly**. The default posting tolerance is two days. Check possible matches, transactions found only in Firefly, and any opening discrepancy before importing. An entry near a date boundary can require review. Resolve uncertain entries in the source data or Firefly and compare again. Avoid importing an extra copy simply because the description differs.

Review the missing lines and deselect any you want to hold back. The projected closing balance reflects the proposed changes. A zero projected discrepancy still needs verification after import.

Rocketfly suggests existing expense and revenue accounts using merchant names and permitted history. Review ambiguous matches and confirm new names before downloading. Firefly creates accounts during import. Use **Review each transaction separately** for exceptions. When a transaction ID at the end of a description matches on the same date and direction across currencies, review the possible match before importing again. Suggestions use accessible accounts and transaction history, including up to 90 earlier days. Search by name or ID, or explicitly choose a new name. Check refunds and both sides of possible transfers. The bank description stays intact. The configuration maps existing names to account IDs. New names are left for importer review. Resolve conflicting IDs for one name or split those rows into separate batches.

## 3. Import one pair at a time

Use a short audit name of 1–20 letters, digits or hyphens. Review the timestamped tag before downloading. A collision can add a suffix such as **-02**. Rocketfly checks existing tags without reserving them. Keep the audit tab open and use another tab for the importer.

| Pass | Files to use together | Duplicate checks |
| --- | --- | --- |
| Standard | The CSV and JSON ending in **-standard** before their extensions | Enabled. Repeated rows are held back. |
| Verified repeats | The CSV and JSON ending in **-verified-repeats** | Disabled. Only explicitly confirmed missing occurrences belong here. |

1. Download the available pair. Keep each batch in a separate folder. If only repeated rows are missing, skip directly to their review.
2. In **Firefly III Data Importer**, select the matching CSV and JSON. The compatibility target is **v2.3.8**, configuration version 3. Check the preview for account, direction, amount, opposing account, tag, date and duplicate settings. Stop if any differ. Review rules that might redirect transactions.
3. Import once. Check the import report and filter Firefly by the audit tag. Compare the posted entries with the selected source lines.
4. Return to Rocketfly and **Compare again**. After a partial import, discard the earlier pair and review only the outstanding rows. Unchanged download progress survives another comparison in the same preview. Closing or reloading the page requires starting again with the original CSV.
5. For a repeated group, verify every occurrence on the bank statement before checking the confirmation. Leave uncertain groups unchecked. With two real identical purchases and zero, one or two existing matches, the missing count should be two, one or zero. Import only the remaining confirmed occurrences. **Never use the repeat JSON with the standard CSV or replay a repeat batch.**
6. Compare again after each import. If every transaction already matched, no files are needed. Check the actual opening and closing balances, remaining differences and verified dates. Only successful checks appear in completed history. Repeating an identical success does not add another completion. The Accounts page shows the last matched period. Later activity still needs a new check.

## Release checks with synthetic data

Run the JavaScript tests from the repository root with Node 22 or later using `node --test scripts/test-*.mjs` in Bash. Run `./mvnw test` with Java 21 for the Java tests. The synthetic round-trip test simulates ledger changes. It does not run the external importer.

For live acceptance, use a disposable Firefly account with an opening balance of 100.00 on 2024-12-31. Create a CSV from the following data.

```csv
Date,Description,Amount,Balance
2025-01-02,Pay,100.00,200.00
2025-01-03,Shop,-20.00,180.00
2025-01-04,Cafe,-5.00,175.00
2025-01-04,Cafe,-5.00,170.00
```

- Select January 2025. Expect two standard rows and two held repeats. Import only Pay first by deselecting Shop. Verify the next standard export contains Shop alone.
- Leave the Cafe confirmation unchecked and check that no repeat file is offered. Confirm only after verifying both purchases. Check the duplicate settings and tagged rows in the importer. Verify the closing balance is 170.00 and compare twice to check history.
- In a separate run, simulate an accidental duplicate. Reject the group, correct the statement and its closing balance, and compare again. Never approve an accidental duplicate to clear the warning.
- Check a profile without grants, revoke an opposing account before download and verify the old files cannot be regenerated using that ID. Keep credentials and real statements out of test fixtures and screenshots.
