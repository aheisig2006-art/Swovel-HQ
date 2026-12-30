# Data model

Types with comments: `shared/types.ts`. Every collection below is at the top level unless noted.

| Collection | Holds | Key |
|---|---|---|
| `users`, `users/*/devices` | Staff and their push registrations | Auth uid |
| `userPrefs`, `invites` | Notification choices; pending access | uid; email |
| `settings` | `shop`, `purchasing`, `ownership` | fixed |
| `suppliers` | Contacts, schedule, reminders, message template | id |
| `products` / `productPurchasing` | Product and stock / price and order quantity | same id |
| `stockMovements` | Every count, adjustment and delivery | id |
| `counts` | Counting sessions and results | id |
| `lowStockReports` | Reports and their resolution | id |
| `weeks`, `weeks/*/revisions` | Worksheet; frozen copy per share or submission | week start date |
| `orders`, `deliveries` | Supplier order; what arrived | id |
| `audit` | Status, PO and staff changes | id |
| `closings`, `closings/*/progress`, `closingDays` | Record, item progress, who has the night | business date |
| `files`, `files/*/photos` | Reference pages (plain text with simple marks, see `shared/files.ts`) and their photos as bytes, 900 KB at most each | id |
| `closingTemplates`, `trainingTemplates`, `trainingRecords` | Editable templates; per-employee copies | id |
| `instructions`, `instructionAcks` | Notes for closers and "Got it" | id |
| `tasks`, `notifications` | Private tasks; in-app notifications | id |
| `connectorLinks` | Hashed sign-in for the owner's Claude connector; no client can read it | uid |
| `signInPasses`, `signInRequests` | Hashed secrets from invitations and installed apps; links waiting for an app. No client can read them | hash; random request id |

## Rules that must stay true
- **Money is never a decimal.** Unit prices are whole ten-thousandths of a dollar (`priceE4`); each line rounds to cents and totals add cents. A missing price is `null` and flagged, never zero.
- **Quantity `null` means never counted.** It is not zero.
- **History is copied, not linked.** Worksheets, orders, closings and training keep their own names and prices.
- **One closing per business date**, because the date is the document id. Same for weeks.
- **A delivery applies once.** Each carries a receipt number the server checks.
- **"Overdue", "Ready" and "Awaiting PO" are calculated**, not stored.
- **A late count cannot undo newer stock.** Changes made during a count are carried forward.

## Room for later
`stockMovements`, `deliveries`, `orders` and worksheet revisions already hold what usage, seasonality, safety-stock and price-history features need. Waste would be a new movement type. Opening or deep-cleaning lists can reuse the checklist template shape. Nothing predictive is implemented.
