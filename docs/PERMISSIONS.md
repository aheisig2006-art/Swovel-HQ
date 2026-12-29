# Permissions

On screen the roles are called **Cafe Manager** (`manager`), **Bookstore Manager** (`supervisor`), **Closer** (`closer`) and **Employee** (`employee`). Only the labels differ; the stored names are the ones in backticks.

**Preview** (managers only) shows the app as another role. It is a display change in the manager's own session: `src/lib/write.ts` drops every database write and `call()` refuses every server action while it is on. Pages must import write functions from `src/lib/write.ts`, never from `firebase/firestore`. It shows the screens, not the access rules, which the rule tests cover.

Enforced twice: `firestore.rules` for direct reads and writes, and a role check on every action in `functions/src`. Hidden buttons are a convenience, not the protection. Tests: `tests/emulator/`.

| | Manager | Supervisor | Closer |
|---|---|---|---|
| Product names and quantities | Yes | Yes | Read (needed for low-stock reports) |
| Prices, suppliers, worksheets, orders, PO numbers | Yes | Read | No |
| Enter PO numbers | Yes | Yes | No |
| Move worksheet status | Yes | Some steps | No |
| Submit an inventory count | Yes | Yes | No |
| Adjust stock, place or receive orders | Yes | No | No |
| Report low stock | Yes | Yes | Yes |
| Resolve low-stock reports | Yes | No | No |
| Closing checklist | All nights | Only if assigned | Own nights |
| Notes for closers | All | Shop-wide, or addressed to them | Shop-wide, or addressed to them |
| Training, employees, settings, export | Yes | No | No |
| Tasks | Own, or shared with them | No | No |

- Signing in with Google grants nothing. Access needs an active staff record, created only by the server from an invitation or the one-time bootstrap email, and only for a verified Google email.
- Deactivating someone cuts off access immediately. Their history stays.
- No client, including a manager's, can write roles, stock quantities, order or worksheet statuses, PO numbers, sign-offs, deliveries, the change log or notifications.
- Rules cannot hide single fields, so prices live in `productPurchasing`, apart from `products`.
- **One limit to know:** a product's *notes* are stored with the product, which closers can read. Do not put prices there.
- Anyone with owner access to the Firebase project can see everything, including private tasks.

## Employee role and files

An **Employee** can read files shared with everyone, their own account and the shop settings document. Nothing else: no stock, reports, closing, instructions or notifications from the shop.

Each file has an audience: all employees, closers and managers, both managers, or Cafe Manager only. The app stores the matching roles in `readers`, and the rules check that list for the page and for each of its photos. Archiving a file sets `readers` to the manager alone. Only managers write files.

## Claude connector
`functions/src/connector.ts` lets the owner's own Claude account add tasks by voice or text. It has one tool, `add_task`.
- Only the owner can approve it, on `/connect-claude` while signed in. Claude then acts as that person, and every call checks again that they are still an active owner.
- It cannot read, change or delete anything, and it cannot reach inventory, orders or closing.
- Approval codes go only to claude.ai, last five minutes and work once. Access tokens last an hour. The connection lapses after 60 days without use.
- Only hashes are stored, in `connectorLinks`, which the rules hide from every client.
- To cut it off: Account > Claude connection > Disconnect.
