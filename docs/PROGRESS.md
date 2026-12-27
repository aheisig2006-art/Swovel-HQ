# Progress

Updated 2026-12-27. Nothing is deployed.

- **Implemented**: the code exists. **Tested**: checked automatically against the Firebase emulators. **Blocked**: needs something from outside the code.

| Phase | Implemented | Tested | Not tested, or blocked |
|---|---|---|---|
| 1. Foundation, sign-in, roles, dashboard, tasks | Yes | Rules, invitations, first manager, quick add, undo, sign-out wipe | Real Google sign-in needs deployment. Repeating-task screens have only calculation tests |
| 2. Inventory, counting, low stock, suppliers | Yes | Full count with pause and resume, conflicts, reports | CSV import has not been walked through on screen |
| 3. Worksheet, PDF, POs, orders, receiving | Yes | Totals, locking, revisions, PO entry, place, receive | "Open Messages" and phone sharing need a real phone |
| 4. Closing, notes, history | Yes | Full night including offline work, race for the same night, reassignment | |
| 5. Supervisor, training, notifications, PWA | Yes | Supervisor flow, training, each reminder sent once | **Push delivery**, the cloud schedule and installing on phones |
| 6. Tests, accessibility, docs | Yes | WCAG A/AA automated checks and no sideways scrolling, at phone, tablet and desktop size | No screen-reader or real-user testing yet |

Suites: 27 calculation tests, 36 rule and workflow tests, and 15 browser journeys.

## Outstanding, needs the owner
1. Blaze plan upgrade (SETUP step 1).
2. Go-ahead for the first production deployment.
3. Closing hours, and whether accounting applies approval limits per supplier or to the combined total. The app assumes **per supplier** until confirmed.
4. Inventory sheets, accounting worksheet, closing and training checklists, supplier text examples, logo. Everything labeled "Sample" is made up.

## Known limits
- The PDF layout is generic until the college's form is supplied.
- The emulator does not enforce composite indexes. They were compared with the queries by hand, so check order history and notifications right after deploying.
- If another tab is open at sign-out, the offline copy is wiped the next time the app opens signed out.
- App data is not restorable from the JSON export (see RECOVERY.md).
