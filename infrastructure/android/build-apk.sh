#!/usr/bin/env bash
# Builds the IronWatch Android app (APK) in a throwaway Docker container and publishes it at
# https://<ironwatch>/uploads/mobile/ironwatch.apk. Run on the IronWatch server:
#   bash ~/ironwatch/infrastructure/android/build-apk.sh 1.0.0
# Needs only Docker. The Android SDK and Gradle cache live in Docker volumes (iw-android-sdk, iw-gradle) so later
# builds are quick; `docker volume rm iw-android-sdk iw-gradle` frees the space.
#
# Signing key: created once in ~/ironwatch-android (release.jks + keystore.properties). BACK IT UP: without it,
# phones cannot update the app, it has to be uninstalled and installed again.
# Push notifications: put Firebase's google-services.json in ~/ironwatch-android/ before building.
set -euo pipefail

VERSION="${1:-1.0.0}"
SRC="${SRC:-$HOME/ironwatch/apps/android}"
KEYS="$HOME/ironwatch-android"
BASE_URL="${BASE_URL:-https://163.227.190.66:8443}"
BACKEND="${BACKEND:-nexusbmc-backend}"
# versionCode must grow with every release: minutes since 2026-01-01
CODE=$(( ($(date +%s) - 1767225600) / 60 ))

mkdir -p "$KEYS"
chmod 700 "$KEYS"

if [ ! -f "$KEYS/release.jks" ]; then
  echo "Creating the signing key (once) in $KEYS"
  PASS=$(openssl rand -hex 24)
  docker run --rm -v "$KEYS":/keys eclipse-temurin:17-jdk keytool -genkeypair -keystore /keys/release.jks \
    -storepass "$PASS" -keypass "$PASS" -alias ironwatch -keyalg RSA -keysize 4096 -validity 10000 \
    -dname "CN=Webyne IronWatch, O=Webyne, C=IN" >/dev/null
  printf 'storeFile=/keys/release.jks\nstorePassword=%s\nkeyAlias=ironwatch\nkeyPassword=%s\n' "$PASS" "$PASS" > "$KEYS/keystore.properties"
  docker run --rm -v "$KEYS":/keys alpine chown -R "$(id -u):$(id -g)" /keys
  chmod 600 "$KEYS/release.jks" "$KEYS/keystore.properties"
fi

# The app trusts exactly this certificate (IronWatch's own, even when self-signed)
HOSTPORT="${BASE_URL#https://}"
CERT=$(echo | openssl s_client -connect "${CERT_FROM:-127.0.0.1:8443}" -servername "${HOSTPORT%%:*}" 2>/dev/null | openssl x509 -noout -fingerprint -sha256 | cut -d= -f2)
[ -n "$CERT" ] || { echo "Could not read IronWatch's certificate"; exit 1; }

FIREBASE=no
if [ -f "$KEYS/google-services.json" ]; then cp "$KEYS/google-services.json" "$SRC/app/google-services.json"; FIREBASE=yes; fi

echo "Building IronWatch $VERSION (code $CODE) for $BASE_URL, push: $FIREBASE"
docker run --rm \
  -v "$SRC":/project -v "$KEYS":/keys:ro \
  -v iw-android-sdk:/opt/android-sdk -v iw-gradle:/root/.gradle \
  -e ANDROID_HOME=/opt/android-sdk -e GRADLE_USER_HOME=/root/.gradle -e HOST_UID="$(id -u)" -e HOST_GID="$(id -g)" \
  -w /project gradle:8.10.2-jdk17 bash -c '
    set -e
    if [ ! -x /opt/android-sdk/cmdline-tools/latest/bin/sdkmanager ]; then
      echo "Installing the Android SDK (first build only)"
      apt-get update -qq >/dev/null && apt-get install -y -qq unzip >/dev/null
      curl -fsSL -o /tmp/tools.zip https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip
      mkdir -p /opt/android-sdk/cmdline-tools && unzip -q /tmp/tools.zip -d /opt/android-sdk/cmdline-tools
      mv /opt/android-sdk/cmdline-tools/cmdline-tools /opt/android-sdk/cmdline-tools/latest
    fi
    yes | /opt/android-sdk/cmdline-tools/latest/bin/sdkmanager --licenses >/dev/null
    /opt/android-sdk/cmdline-tools/latest/bin/sdkmanager "platforms;android-35" "build-tools;35.0.0" >/dev/null
    cp /keys/keystore.properties /project/keystore.properties
    trap "rm -f /project/keystore.properties /project/app/google-services.json; chown -R $HOST_UID:$HOST_GID /project" EXIT
    gradle --no-daemon -q assembleRelease \
      -PbaseUrl='"$BASE_URL"' -PcertSha256='"$CERT"' -PversionName='"$VERSION"' -PversionCode='"$CODE"'
  '

APK="$SRC/app/build/outputs/apk/release/app-release.apk"
[ -f "$APK" ] || { echo "No APK was built"; exit 1; }
SHA=$(sha256sum "$APK" | cut -d' ' -f1)
SIZE=$(stat -c %s "$APK")
printf '{"versionName":"%s","versionCode":%s,"size":%s,"sha256":"%s","push":%s,"builtAt":"%s"}\n' \
  "$VERSION" "$CODE" "$SIZE" "$SHA" "$([ $FIREBASE = yes ] && echo true || echo false)" "$(date -u +%FT%TZ)" > "$KEYS/android.json"
cp "$APK" "$KEYS/ironwatch-$VERSION.apk"

# Publish next to the virtual-media files the backend already serves
docker exec "$BACKEND" mkdir -p /app/apps/backend/uploads/mobile
docker cp "$APK" "$BACKEND":/app/apps/backend/uploads/mobile/ironwatch.apk
docker cp "$KEYS/android.json" "$BACKEND":/app/apps/backend/uploads/mobile/android.json
echo "Published: $BASE_URL/uploads/mobile/ironwatch.apk ($((SIZE / 1024)) KB, sha256 $SHA)"
