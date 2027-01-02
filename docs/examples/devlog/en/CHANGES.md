<!-- pivot-devlog:managed -->
# Checkout demo (sample data): Change log (L1)

> Based on recorded `file_change` events and requirement summaries. Files changed 3.

## Most frequently edited files

| File | Edits | Lines added/removed | Requirements | Last updated |
| --- | ---: | --- | --- | --- |
| `src/webhook.ts` | 2 | +17 / -4 | REQ-001, REQ-002 | 2026-12-17 |
| `test/webhook.test.ts` | 2 | +28 / -2 | REQ-001, REQ-002 | 2026-12-17 |
| `src/receipts.ts` | 1 | +9 / -2 | REQ-002 | 2026-12-17 |

## Changes by requirement

### REQ-001 · Check the payment amount

- **Files changed** `src/webhook.ts`, `test/webhook.test.ts`
- Check the amount and currency before marking an order as paid.
- Test both an incorrect amount and a currency mismatch.

### REQ-002 · Prevent duplicate receipts

- **Files changed** `src/webhook.ts`, `test/webhook.test.ts`, `src/receipts.ts`
- Record the ID of each processed payment event.
- Replay the same webhook twice and check that only one receipt goes out.
