# Progress

Updated 2026-12-29. **Live at https://swovel-hq.web.app** since 2026-12-28 (UTC). Checked there: the sign-in page loads, signed-out requests to the server are refused, all 9 database indexes are ready, and the five-minute reminder job runs. The first manager has signed in with Google, and the update notice and Chrome's install offer both appear.

- **Implemented**: the code exists. **Tested**: checked automatically against the Firebase emulators. **Blocked**: needs something from outside the code.

| Phase | Implemented | Tested | Not tested, or blocked |
|---|---|---|---|
| 1. Foundation, sign-in, roles, dashboard, tasks | Yes | Rules, invitations, first manager, quick add, undo, sign-out wipe | Repeating-task screens have only calculation tests |
| 2. Inventory, counting, low stock, suppliers | Yes | Full count with pause and resume, conflicts, reports | CSV import has not been walked through on screen |
| 3. Worksheet, PDF, POs, orders, receiving | Yes | Totals, locking, revisions, PO entry, place, receive | "Open Messages" and phone sharing need a real phone |
| 4. Closing, notes, history | Yes | Full night including offline work, race for the same night, reassignment | |
| 5. Supervisor, training, notifications, PWA | Yes | Supervisor flow, training, each reminder sent once | Push confirmed by the owner on one Android phone (2026-12-28). iPhone push and install are untested |
| 6. Tests, accessibility, docs | Yes | WCAG A/AA automated checks and no sideways scrolling, at phone, tablet and desktop size | No screen-reader or real-user testing yet |

**Files, Employee role and closure ranges (2026-12-29 UTC):** implemented and tested, including who can open each file. Real reference pages and the Insight and URM product lists are data in the app, added with `scripts/load-shop-data.mjs`; most still need units, prices and usual quantities. Photos can be added to a file in the app.

**Claude connector, live since 2026-12-28:** lets the owner's Claude account add a task (see PERMISSIONS.md). Tested locally with a standard connector client, and the owner confirmed it in voice mode on an Android phone.

**Invitation emails that sign people in (2026-12-30 UTC):** implemented and tested against the emulators, with Safari and the installed iPhone app simulated as two browsers that share only cookies. Not yet tried on a real iPhone.

**Update button (2026-12-30):** the button did nothing in a second open window (such as a Chrome tab beside the installed app) once the first window had updated. Fixed and tested in Chromium, not yet deployed. Until a device runs the fixed version, closing every Swovel HQ window and tab and opening the app again also loads the newest version.

**Closing alerts (2026-12-31 UTC):** managers are alerted when a closer starts the close, finishes it, messages them, adds a note to an item, or marks one "Unable to complete". "Notes for tomorrow" saves while it is typed, so its alert goes out from the five-minute job once the note has been still for two minutes; signing off sooner puts the note in the finish alert instead. Tested against the emulators, not yet deployed. Adds one function, `itemNoteWritten`.

Suites: 32 calculation tests, 57 rule, workflow and connector tests, 22 browser journeys, and 4 update checks.

## Outstanding, needs the owner
1. A push test on each other person's phone (SETUP step 7).
2. Installing on a real iPhone and Android phone.
3. Closing hours, and whether accounting applies approval limits per supplier or to the combined total. The app assumes **per supplier** until confirmed.
4. Half Mile inventory sheet, accounting worksheet, training checklist, supplier text examples, logo. (The real closing checklist went live 2026-12-28; it is data in the app, not in this repository. See `scripts/load-closing-checklist.mjs`.) Everything labeled "Sample" is made up.

## Known limits
- The PDF layout is generic until the college's form is supplied.
- The emulator does not enforce composite indexes. They were compared with the queries by hand, so check order history and notifications once there is real data.
- If another tab is open at sign-out, the offline copy is wiped the next time the app opens signed out.
- App data is not restorable from the JSON export (see RECOVERY.md).
