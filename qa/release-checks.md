# Rocketfly III patch release notes (draft)

For users upgrading from v0.2.1

- Reconciliation explains when a closing bank balance is needed. Review unmatched Firefly entries on a separate page and follow the suggested steps before comparing again.
- Check a statement even when the first or last days have no transactions. Only confirmed matches count toward a reconciled period.
- Review repeated transactions separately and use the matching CSV and JSON together. A downloaded batch can be resumed in the same unchanged preview. Reloading requires the original statement.
- Account amounts use Firefly currency definitions. No exchange rates or conversions are applied.
- When email recovery is unavailable, the sign-in page directs users to their administrator.

## Acceptance record

Use synthetic data only. Record build, device, browser, result and any reproduction steps for each check. Keep these results separate from Chromium CI.

| Check | Procedure | Status |
| --- | --- | --- |
| Physical phone | Open account, budget and reconciliation in portrait and landscape. Check long descriptions, touch targets, scrolling and closing balance help with the keyboard open. | Pending |
| Browser zoom | Set desktop zoom to 200% at 1280px. Confirm charts and actions remain reachable and the page fits. CI simulates the effective width only. | Pending |
| Contrast | Measure text and focus indicators on normal, warning and error backgrounds. Check at least 4.5 to 1 for ordinary text and 3 to 1 for large text and control boundaries. Record measured ratios. | Pending |
| VPS | Verify the displayed build, sign out, press Back and check that protected data stays hidden. Verify password recovery instructions with mail disabled. | Pending |

Installation and restoration checks, transfer testing against real accounts and stable release approval remain separate milestones.
