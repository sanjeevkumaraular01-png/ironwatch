# IronWatch mobile app (Flutter)

The native Android app that replaces the WebView app in `apps/android`: same package name
(`com.webyne.ironwatch`) and signing key, so it installs over it as an update. iOS can be added later
(the code is platform-neutral; a Mac is needed to build it).

## What it talks to

The existing IronWatch API (`/api/v1`): JWT login with optional 2-step code, refresh token (30 days for this
app's user agent), `X-Organization-Id` on every call. Nothing new on the server.

## Layout

- `lib/core` — config (build-time `BASE_URL`, `CERT_SHA256`, `APP_VERSION`), API client (Dio: bearer, org
  header, quiet token refresh, certificate pin), auth state (Riverpod), app lock (local_auth).
- `lib/app` — theme (the web app's colours), router (go_router: login, staff tabs, customer portal tabs).
- `lib/features` — one folder per screen group.

## Build

There is no Flutter SDK on the development laptop; builds run in Docker on the IronWatch server:

```bash
# release, signed, published at /uploads/mobile/ironwatch.apk (Settings → Mobile app offers it)
bash ~/ironwatch/infrastructure/android/build-flutter.sh 2.0.0
```

For a quick check without signing (analysis, tests, debug APK):

```bash
cd ~/ironwatch/apps/mobile
docker run --rm -v "$PWD":/work -v iw-flutter-pub:/root/.pub-cache -v iw-flutter-gradle:/root/.gradle \
  -w /work ghcr.io/cirruslabs/flutter:stable sh -c "flutter pub get && flutter analyze && flutter test && flutter build apk --debug"
```

The Flutter image is `ghcr.io/cirruslabs/flutter:stable` (Flutter 3.44 at the time of writing).
