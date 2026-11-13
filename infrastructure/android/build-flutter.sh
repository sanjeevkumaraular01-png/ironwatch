#!/usr/bin/env bash
# Builds the IronWatch Flutter app (apps/mobile) as a signed release APK in Docker and publishes it at
# https://<ironwatch>/uploads/mobile/ironwatch.apk, where Settings → Mobile app offers it. Run on the IronWatch server:
#
#   bash ~/ironwatch/infrastructure/android/build-flutter.sh 2.0.0
#
# Same signing key as the first (WebView) app, in ~/ironwatch-android (release.jks + keystore.properties), so
# this app installs over it as an update. versionCode = minutes since 2026-01-01, so every build is newer.
# Needs: docker, the ghcr.io/cirruslabs/flutter:stable image, the IronWatch stack running (for the cert pin).
set -euo pipefail

VERSION="${1:-2.0.0}"
BASE_URL="${BASE_URL:-https://163.227.190.66:8443}"
# APK_NAME=ironwatch-beta.apk publishes under another name and leaves android.json (the app people are offered) alone
APK_NAME="${APK_NAME:-ironwatch.apk}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SRC="$ROOT/apps/mobile"
KEYS="$HOME/ironwatch-android"
IMAGE="${FLUTTER_IMAGE:-ghcr.io/cirruslabs/flutter:stable}"
CODE=$(( ( $(date -u +%s) - $(date -u -d 2026-01-01 +%s) ) / 60 ))
HOSTPORT="${BASE_URL#https://}"

[ -f "$KEYS/release.jks" ] || { echo "No signing key in $KEYS: run build-apk.sh once (it creates the key), then this."; exit 1; }

# Push notifications: the Firebase project's google-services.json, kept next to the signing key
PUSH=false
if [ -f "$KEYS/google-services.json" ]; then
  cp "$KEYS/google-services.json" "$SRC/android/app/google-services.json"; PUSH=true
else
  rm -f "$SRC/android/app/google-services.json"
  echo "No $KEYS/google-services.json: building without push notifications (see docs/MOBILE-PUSH.md)"
fi

# The app trusts exactly this certificate (IronWatch's own, even when self-signed)
CERT=$(echo | openssl s_client -connect "${CERT_FROM:-127.0.0.1:8443}" -servername "${HOSTPORT%%:*}" 2>/dev/null | openssl x509 -noout -fingerprint -sha256 | cut -d= -f2)
[ -n "$CERT" ] || { echo "Could not read the TLS certificate of ${CERT_FROM:-127.0.0.1:8443}"; exit 1; }

echo "Building IronWatch app $VERSION ($CODE) for $BASE_URL, certificate $CERT, push=$PUSH"
HOST_UID=$(id -u); HOST_GID=$(id -g)
docker run --rm \
  -v "$SRC":/project -v "$KEYS":/keys:ro \
  -v iw-flutter-pub:/root/.pub-cache -v iw-flutter-gradle:/root/.gradle \
  -w /project "$IMAGE" bash -c '
    set -e
    cp /keys/keystore.properties /project/android/keystore.properties
    trap "rm -f /project/android/keystore.properties; chown -R '"$HOST_UID:$HOST_GID"' /project" EXIT
    flutter --version | head -1
    flutter pub get
    flutter analyze
    flutter test
    flutter build apk --release --build-name='"$VERSION"' --build-number='"$CODE"' \
      --dart-define=BASE_URL='"$BASE_URL"' --dart-define=CERT_SHA256='"$CERT"' --dart-define=APP_VERSION='"$VERSION"'
  '

APK="$SRC/build/app/outputs/flutter-apk/app-release.apk"
[ -f "$APK" ] || { echo "Build produced no APK"; exit 1; }

# Publish where the backend serves uploads (same place and manifest as build-apk.sh)
UPLOADS=$(docker inspect nexusbmc-backend --format '{{range .Mounts}}{{if eq .Destination "/app/apps/backend/uploads"}}{{.Source}}{{end}}{{end}}')
[ -n "$UPLOADS" ] || { echo "Could not find the backend uploads volume"; exit 1; }
SIZE=$(stat -c %s "$APK"); SHA=$(sha256sum "$APK" | cut -d' ' -f1)
docker run --rm -v "$UPLOADS":/u -v "$APK":/apk:ro alpine sh -c "mkdir -p /u/mobile && cp /apk /u/mobile/$APK_NAME"
if [ "$APK_NAME" = "ironwatch.apk" ]; then
  printf '{"versionName":"%s","versionCode":%s,"size":%s,"sha256":"%s","push":%s,"flutter":true,"builtAt":"%s"}\n' \
    "$VERSION" "$CODE" "$SIZE" "$SHA" "$PUSH" "$(date -u +%FT%TZ)" > "$KEYS/android.json"
  docker run --rm -v "$UPLOADS":/u -v "$KEYS/android.json":/j:ro alpine cp /j /u/mobile/android.json
fi
echo "Published: $BASE_URL/uploads/mobile/$APK_NAME ($((SIZE / 1024)) KB, sha256 $SHA)"
