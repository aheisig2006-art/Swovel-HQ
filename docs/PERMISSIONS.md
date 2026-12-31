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

- Signing in grants nothing. Access needs an active staff record, created only by the server from an invitation, or from the one-time bootstrap email with Google, and only for a verified email.
- Deactivating someone cuts off access immediately. Their history stays.
- No client, including a manager's, can write roles, stock quantities, order or worksheet statuses, PO numbers, sign-offs, deliveries, the change log or notifications.
- Rules cannot hide single fields, so prices live in `productPurchasing`, apart from `products`.
- **One limit to know:** a product's *notes* are stored with the product, which closers can read. Do not put prices there.
- Anyone with owner access to the Firebase project can see everything, including private tasks.

## Signing in
An invitation email signs the person in: they tap its link and nothing else. Google sign-in, or asking for a link with any invited address, also works. There are no passwords and no codes.
- **Invitation links** carry a secret that works for 7 days on any device, so it survives mail scanners and a second phone. Whoever holds the email can use it, so it should not be forwarded. Cancelling the invitation or deactivating the person ends it. Resend makes a new one.
- **Installed iPhone apps** share nothing with Safari except the cookies copied at Add to Home Screen (iOS 17.2 and later). Safari therefore keeps a one-use, 30-day secret in the `swovel_pass` cookie, and the new app uses it on first start. Signing out deletes it.
- **Links someone asks for** sign in the browser that asked. Opened elsewhere, the page asks "Sign in to the app that is waiting?", and after a yes the waiting app signs itself in. This is weaker than typing a code: a stranger could request a link for an employee's address and get in if that employee opened the email and said yes.
- The secrets are stored as hashes in `signInPasses`, and confirmed links for 10 minutes in `signInRequests`. The rules hide both from every client.
- Firebase requires its password provider to be on for emailed links, so anyone could register an address with a password of their own. Inviting someone therefore reserves a clean account for that address and replaces any that might carry a password (`prepareAccount` in `functions/src/people.ts`). An invitation can only be claimed through that account, or through one that has only ever used Google.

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
