# SACONE Staff

Android app for employees. Staff sign in with their own SACONE ERP login and see only their own data:

- **Today**: check in / check out (with GPS location when the phone allows it), hours worked, profile.
- **Attendance**: month calendar and totals.
- **Leave**: apply for leave, withdraw a pending request, see whether it was approved.
- **Advances**: salary advances and what has been recovered.
- **Payslips**: approved and paid payslips; save/share as PDF or print.

Every call goes to `/api/me/...`, which always answers for the signed-in user. Managers run employees,
leave approvals, advances and payroll from the ERP (**Business → Employees & Payroll**).
A user needs the `hr.self.view` permission (and `hr.self.create` to check in or apply for leave); every
staff role has both by default.

## Run in development

```sh
npm install
npx expo start            # Expo Go / dev build on a phone
npx expo start --web      # in a browser: open http://localhost:8081/?api=http://<server>:<port>
```

The first screen asks for the server address (the same SACONE server the ERP and SAC-POS use, e.g.
`http://192.168.1.10:4000`). On the web build, `?api=` sets it. There is no guessed default.
For testing, point it at a test API with a copied database, never the live server.

`npm run typecheck` checks the TypeScript.

## Release APK

The GitHub workflow `.github/workflows/sacone-staff.yml` builds a signed APK only when run by hand
(Actions → SACONE Staff app → Run workflow). Add these repository secrets first:
`STAFF_KEYSTORE_BASE64`, `STAFF_KEYSTORE_PASSWORD` and `STAFF_KEY_ALIAS`. The SAC-POS key may be reused.
Releases are tagged `sacone-staff-v<version>-b<build>`.

To build locally after `npx expo prebuild --platform android`, set `STAFF_KEYSTORE` (path),
`STAFF_KEYSTORE_PASSWORD`, `STAFF_KEY_ALIAS` and optionally `STAFF_KEY_PASSWORD`, then run
`cd android && ./gradlew assembleRelease`. Never commit the keystore or its passwords.

Package name: `com.vyomtrana.saconestaff`.
