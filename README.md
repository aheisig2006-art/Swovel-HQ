# Swovel HQ

Private operations app for the Swovel coffee shop: inventory, weekly purchasing paperwork, PO numbers, supplier orders, closing checklists, training and the manager's own tasks. React, TypeScript, Tailwind and Firebase, installable on phones.

**Status:** live at https://swovel-hq.web.app, waiting for the first manager to sign in. See [docs/PROGRESS.md](docs/PROGRESS.md) for what is implemented, tested and blocked.

| Document | Read it for |
|---|---|
| [docs/SETUP.md](docs/SETUP.md) | Firebase setup, first deployment, first manager, push, logo |
| [docs/PROGRESS.md](docs/PROGRESS.md) | Current state by phase and outstanding items |
| [docs/PERMISSIONS.md](docs/PERMISSIONS.md) | Who can do what, and where it is enforced |
| [docs/DATA_MODEL.md](docs/DATA_MODEL.md) | Collections, invariants, room for future features |
| [docs/RECOVERY.md](docs/RECOVERY.md) | Exports, backups and restoring |

## Run it locally

Needs Node 24 and Java 21. No Firebase account or real data is touched.

```bash
npm install
npm run emulators     # terminal 1
npm run dev:local     # terminal 2, then open http://localhost:5173
```

Sign in as `manager@example.test` (the emulator's first manager), then load sample data under More > Import, export and sample data.

## Commands

| Command | What it does |
|---|---|
| `npm test` | Money, dates, reminders and other calculations |
| `npm run test:emulator` | Security rules and server workflows |
| `npm run test:e2e` | Walks every role through the real screens, with offline, accessibility and width checks. Set `SHOTS=dir` for screenshots. Run `npx playwright install chromium` once first |
| `npm run build` | Type check and production build into `dist/` |
| `npm run deploy` | Tests, builds and deploys. **This changes production** |

Stop `npm run emulators` before `test:emulator` or `test:e2e`; they start their own.

## Layout

- `shared/`: business rules with no Firebase in them, used by both the app and the server
- `functions/src/`: privileged actions, triggers and the five-minute reminder job
- `src/`: the app. `pages/` screens, `components/` design system, `lib/` data access
- `firestore.rules`, `firestore.indexes.json`: database access and indexes
- `tests/`: `unit`, `emulator`, `e2e`

This repository is public. Never commit supplier prices or contacts, employee names, email addresses, or keys. Real documents go in through the app or CSV import, not into the code.
