# Push notifications to the Android app

The IronWatch app (`apps/mobile`, Flutter) gets alerts as phone notifications through **Firebase Cloud
Messaging (FCM)**. Everything in IronWatch is built; what is missing is a Firebase project of your own, which
only you can create. Two files come out of it: one for the app build, one for the server.

Browsers keep using Web Push (VAPID); this is only about the app.

## What you do once (about 15 minutes)

1. **Create a Firebase project** at https://console.firebase.google.com (any Google account; the free plan is
   enough, FCM costs nothing). Name it e.g. *Webyne IronWatch*. Google Analytics can stay off.
2. **Add an Android app** to the project: package name `com.webyne.ironwatch` (must match exactly), nickname
   *IronWatch*. SHA-1 is not needed for push. Download **`google-services.json`**.
3. **Make a service account key** for the server: Firebase console → Project settings (gear) → *Service
   accounts* → *Generate new private key*. This downloads a JSON file (`<project>-firebase-adminsdk-....json`).
   It can send notifications to every phone of the project, so treat it like a password.
4. Copy both files to the IronWatch server:
   ```bash
   scp google-services.json nexusadmin@163.227.190.66:~/ironwatch-android/google-services.json
   scp <project>-firebase-adminsdk-*.json nexusadmin@163.227.190.66:~/ironwatch-android/fcm-service-account.json
   ```
5. On the server, give the backend the service account and restart it:
   ```bash
   cd ~/ironwatch/infrastructure/docker
   chmod 600 ~/ironwatch-android/fcm-service-account.json
   echo "FCM_SERVICE_ACCOUNT_B64=$(base64 -w0 ~/ironwatch-android/fcm-service-account.json)" >> .env
   docker compose up -d backend
   docker logs nexusbmc-backend 2>&1 | grep -i "Firebase project"   # "Push to phones through Firebase project <id>"
   ```
6. Build and publish the app again; the script picks up `google-services.json` by itself:
   ```bash
   bash ~/ironwatch/infrastructure/android/build-flutter.sh 2.2.0
   ```
   The log says `push=true`. People install the update from Settings → Mobile app as usual.

## What happens in the app

- After sign-in the app asks Android for notification permission (Android 13+), gets an FCM token and
  registers it with IronWatch (`POST /push/mobile/devices`, one row per phone in `mobile_devices`). It
  registers again on every start and whenever Firebase rotates the token.
- **Account → Alerts on this phone** shows the state (on, off, not allowed, not set up on the server) and lets
  the person choose the lowest severity for this phone (*Critical only*, *Warning and above*, *Everything*),
  send a test notification, or turn it off. Customers in the portal have the same tile.
- Two notification channels: *Critical alerts* (sound and vibration, highest priority) and *Alerts*. Android
  shows messages that arrive while the app is in the background or closed; the app shows those that arrive
  while it is open. Tapping one opens the server (`/servers/<id>`), the alerts list, or the customer's portal.
- Signing out hands the token back (`POST /push/mobile/unregister`) so the next person on the phone does not
  get this person's alerts.

## What happens on the server

- Who gets an alert is the same rule as for browsers (`PushService.notify`): alerts about a server go to the
  people allowed to see that server, at or above the severity they chose for the device; organization-wide
  notices only to owners and admins; customers get the portal link.
- `FcmService` sends through the FCM HTTP v1 API with a short-lived access token it makes itself from the
  service account (a signed JWT, exchanged at Google's token endpoint, cached for an hour). No Firebase SDK.
- A token Firebase reports as gone (`UNREGISTERED`, app removed) is deleted; other failures are logged as
  `Push to phone <id> failed: ...` and the next alert tries again.
- Without `FCM_SERVICE_ACCOUNT_B64` (or `FCM_SERVICE_ACCOUNT` = a file path) the feature is off:
  `GET /push/mobile/config` answers `{ enabled: false }` and registration answers 503.

## Checking it works

1. Install the new app, sign in, open Account → *Alerts on this phone*: it should say **On · Warning and
   above**. Press *Send a test*: a notification *IronWatch notifications work* appears within seconds.
2. Lock the phone and send another test from the web app (Settings → Mobile app → Send test): it should
   arrive with the phone locked.
3. The next real alert (a server going offline, a sensor out of range) arrives the same way; tapping it
   opens that server.

## If it does not

| Symptom | Look at |
|---|---|
| Account page says *This build of the app has no Firebase configuration* | the APK was built without `~/ironwatch-android/google-services.json`; rebuild (step 6) |
| *Not set up on this IronWatch yet* | `FCM_SERVICE_ACCOUNT_B64` missing or unreadable; `docker logs nexusbmc-backend \| grep -i fcm` |
| *Notifications for IronWatch are off in the phone settings* | Android Settings → Apps → IronWatch → Notifications → allow, then *Turn on* |
| Test says *sent* but nothing shows | battery saver / restricted background for IronWatch; the *Alerts* channel muted in Android |
| Backend log `Google token endpoint answered 400: Invalid JWT Signature` | the service-account key was revoked or the base64 got a line break; regenerate and redo step 5 |
| Backend log `FCM answered 403 ... SENDER_ID_MISMATCH` | `google-services.json` and the service account are from different Firebase projects |
