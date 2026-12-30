# Setup and deployment

## Already done in the `swovel-hq` Firebase project
- Web app "Swovel HQ" registered
- Google sign-in enabled
- Email link sign-in: enabled as of 2026-12-30, see step 5
- Firestore `(default)` created in `us-west1`, production mode
- Blaze plan active, Web Push key pair generated
- First deployment done: rules, indexes, five functions and the website

## 1. Upgrade to the Blaze plan (owner only)
[Usage and billing](https://console.firebase.google.com/project/swovel-hq/usage/details) > Modify plan > Blaze. Cloud Functions, which run invitations, sign-offs and reminders, are not available on the free plan. Usage for one shop should stay within the free allowances, but that is an estimate and not a cap. Set a budget alert of about $5. An alert emails you; it does not stop charges.

## 2. App settings
Copy `.env.example` to `.env.local` and fill it in from Project settings > General > Your apps.

For push notifications: Project settings > Cloud Messaging > Web Push certificates > Generate key pair. Put the **public** key in `VITE_FIREBASE_VAPID_KEY`. These values are built into the app, so rebuild and redeploy after changing them. Leave it blank and the app runs with in-app notifications only.

## 3. Server settings
Copy `functions/.env.example` to `functions/.env.swovel-hq`:
- `BOOTSTRAP_MANAGER_EMAIL`: the Google account of the first manager
- `APP_URL`: `https://swovel-hq.web.app`, or your own domain

Both `.env` files are ignored by git. Keep them that way.

## 4. Deploy
```bash
npm install
npx firebase login
npm run deploy
```
This publishes the rules, indexes, functions and website. Notes for the first time:
- Firebase will ask to enable several Google Cloud services. That is expected.
- A first functions deploy sometimes fails while permissions spread. Wait a few minutes and run `npx firebase deploy --only functions` again.
- Indexes can take several minutes. Screens that need one show a loading error until it is ready.
- Do not hide the output (for example with `| tail`). The tool stops to ask a question and looks frozen.
- It works from [Google Cloud Shell](https://shell.cloud.google.com/?project=swovel-hq) without `firebase login`. Run `nvm use 24` first.
- If asked about a cleanup policy for container images, accept. It stops old builds from accumulating storage charges.

## 5. First manager
Open the site and sign in with the bootstrap account. It becomes the owner. The setting is ignored once an owner exists. Everyone else needs an invitation: More > Employees > Invite, using any email address they can open on their phone. The app emails them a link that signs them in and works for 7 days. Resend is on the same page.

For addresses that are not Google accounts, turn on Authentication > Sign-in method > Email/Password, and **Email link (passwordless sign-in)** below it. Do this only after the functions that reserve accounts are deployed (see PERMISSIONS.md). Firebase sends the emails from `noreply@swovel-hq.firebaseapp.com`, so a first one may land in spam.

Ownership can move to another manager later in More > Employees. Records keep their original names.

## 6. Finish setup in the app
Home shows a "Finish setting up" list: closing hours, products, closing checklist, approval policy. **Missed-closing alerts stay off until you confirm the hours**, so the app never raises alarms based on guessed ones.

## 7. Install and test notifications on each phone
The app offers to install itself: a pop-up in Chrome and Edge on computers and Android, and Add to Home Screen steps on iPhone. "Not now" hides it for 14 days; Account always has it.
- **iPhone:** Share > Add to Home Screen, then open it from the icon. Apple only allows push for installed web apps.
- **Android and computers:** tap Install in the pop-up, or use the browser menu.
- Then Account > Notifications > turn on, and **Send a test**. Do not rely on push until the test has arrived with the phone locked.
- The test says whether it reached a device or only the bell. Never call server functions with `httpsCallable`: a Firebase bug ([#10135](https://github.com/firebase/firebase-js-sdk/issues/10135)) makes it cancel the device's push registration. `post()` in `src/lib/data.ts` avoids it.

## 8. Optional: add tasks through Claude
1. Open the app and tap Update if it offers. An older copy of the app does not know the approval page.
2. On claude.ai, open Settings > Connectors, add a custom connector, and enter `https://swovel-hq.web.app/mcp`. Leave the sign-in settings as they are.
3. Click Connect, then Allow on the Swovel HQ page.
4. In the Claude app, say or type "Add a task to Swovel HQ: ...".

This needs `APP_URL` in `functions/.env.swovel-hq` to match the address people use. Voice mode support for custom connectors is unreliable as of December 2026. Dictating into a normal chat uses the typed route instead.

## Custom domain
Add it under Hosting, then under Authentication > Settings > Authorized domains, and update `APP_URL`.

## Replacing the logo
Replace `public/logo.svg` with a square SVG, run `npm run icons`, rebuild and deploy. Phones that already installed the app may keep the old icon until it is reinstalled.
