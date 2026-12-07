# IT Asset System

Asset tracking dashboard for IT equipment: assets grouped by category, Excel import/export, PDF reports, activity log, and role-based UI.

**Live demo:** <https://henrieabril-bit.github.io/IT-Asset-System/>

## Features

- Dashboard with KPI cards, status/category/department charts (Chart.js) and a data-health check for duplicate serial numbers
- Asset CRUD with serial-number uniqueness check (placeholder serials like N/A are allowed)
- Folder-style categories with rename/delete (batched writes)
- Dynamic category/department options built from existing inventory
- Excel import (preview before import) and Excel/PDF export
- Activity log and user management (admin/staff roles), plus self-service password change
- Real-time list updates through a Firestore `onSnapshot` listener
- Offline-first Firestore cache (works when the connection drops)

## Stack

- Vanilla JavaScript (ES modules), HTML, CSS
- Firebase Firestore (compat-free modular SDK 10.7.1)
- CDN libraries: Chart.js, XLSX, jsPDF + AutoTable

## Files

| File | Purpose |
| --- | --- |
| `index.html` | Layout and modals |
| `app.js` | Application logic |
| `utils.js` | Pure helpers (escaping, dates, spreadsheet parsing, duplicate detection) |
| `firebase.js` | Firebase project config |
| `style.css` | Styles |
| `tests/` | Unit tests for the pure helpers |

`main.js`, `service.js` and `ui.js` are leftovers from an unfinished refactor and are not loaded by `index.html`.

## Run locally

ES modules need a server, not `file://`:

```powershell
npx serve .
# or use the VS Code "Live Server" extension
```

## Tests

```powershell
node --test tests/utils.test.mjs
```

## Deploy

The site is served from GitHub Pages on this repository's `main` branch.

## Security notes

Passwords are now stored as PBKDF2-SHA-256 hashes with a per-user salt (legacy plaintext passwords are upgraded automatically on the next successful login), and the app no longer keeps passwords in `localStorage`.

However, **the current architecture is still demo-grade**:

- Login and role checks run in the browser. A user can edit `localStorage` to claim an admin role.
- Firestore rules are currently open: anyone with the project URL can read and write the data without signing in.

To make it production-ready:

1. Enable Firebase Authentication (Email/Password) in the Firebase console.
2. Migrate logins to `signInWithEmailAndPassword` and roles to a `users/{uid}` document.
3. Deploy the rules in `firestore.rules.example` (rename to `firestore.rules`) with `firebase deploy --only firestore:rules`.

The example rules grant reads to signed-in users, writes to staff/admins, and admin-only access to the users and logs collections.
