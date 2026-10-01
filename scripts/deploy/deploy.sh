#!/usr/bin/env bash
# Deploy or update Webyne IronWatch with Docker Compose on a Linux server.
#
# First deployment (creates infrastructure/docker/.env with strong random secrets):
#   DOMAIN=ironwatch.example.com API_DOMAIN=api.ironwatch.example.com \
#   LETSENCRYPT_EMAIL=ops@example.com ADMIN_EMAIL=admin@example.com \
#   bash scripts/deploy/deploy.sh
#
# Update after pulling new code:   bash scripts/deploy/deploy.sh
#
# ADMIN_PASSWORD: pass it yourself, or leave it out and a random one is generated and saved
# to infrastructure/docker/ADMIN_PASSWORD.txt (readable by root only). Change it after first login.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT/infrastructure/docker"

rand() { openssl rand -hex "${1:-32}"; }

if [ ! -f .env ]; then
  : "${DOMAIN:?First deployment: set DOMAIN=your.domain}"
  : "${LETSENCRYPT_EMAIL:?First deployment: set LETSENCRYPT_EMAIL=you@example.com}"
  API_DOMAIN="${API_DOMAIN:-api.$DOMAIN}"
  ADMIN_EMAIL="${ADMIN_EMAIL:-admin@$DOMAIN}"
  echo "== Creating .env for https://$DOMAIN"
  cp .env.docker .env
  chmod 600 .env
  set_env() { # key value: replace the line KEY=... in .env
    local k="$1" v="$2"
    v="${v//\\/\\\\}"; v="${v//&/\\&}"; v="${v//|/\\|}"
    sed -i "s|^${k}=.*|${k}=${v}|" .env
  }
  set_env DB_PASSWORD "$(rand 24)"
  set_env REDIS_PASSWORD "$(rand 24)"
  set_env JWT_SECRET "$(rand 48)"
  set_env JWT_REFRESH_SECRET "$(rand 48)"
  set_env ENCRYPTION_KEY "$(rand 32)"
  set_env GRAFANA_ADMIN_PASSWORD "$(rand 16)"
  set_env DOMAIN "$DOMAIN"
  set_env API_DOMAIN "$API_DOMAIN"
  set_env FRONTEND_URL "https://$DOMAIN"
  set_env BACKEND_PUBLIC_URL "https://$DOMAIN"
  set_env LETSENCRYPT_EMAIL "$LETSENCRYPT_EMAIL"
  set_env TLS_COMMON_NAME "$DOMAIN"
  set_env TLS_SAN "DNS:$DOMAIN,DNS:$API_DOMAIN"
  set_env ADMIN_EMAIL "$ADMIN_EMAIL"
  if [ -n "${ADMIN_PASSWORD:-}" ]; then
    set_env ADMIN_PASSWORD "$ADMIN_PASSWORD"
  else
    pw="Iw-$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-20)!"
    set_env ADMIN_PASSWORD "$pw"
    umask 077
    printf 'IronWatch admin login\n  URL:      https://%s\n  Email:    %s\n  Password: %s\nChange it after the first login, then delete this file.\n' "$DOMAIN" "$ADMIN_EMAIL" "$pw" > ADMIN_PASSWORD.txt
    echo "== Generated an admin password: see $(pwd)/ADMIN_PASSWORD.txt"
  fi
  [ -n "${NO_LETSENCRYPT:-}" ] && set_env COMPOSE_PROFILES ""
fi

if grep -q '=CHANGE_ME$' .env; then
  echo "!! .env still has CHANGE_ME values:"; grep -n '=CHANGE_ME$' .env | cut -d= -f1; exit 1
fi

echo "== Building images (first build takes 5-15 minutes)"
docker compose build --pull

echo "== Starting services"
docker compose up -d --remove-orphans

echo "== Waiting for the backend to become ready"
for i in $(seq 1 60); do
  state=$(docker inspect -f '{{.State.Health.Status}}' nexusbmc-backend 2>/dev/null || echo missing)
  [ "$state" = "healthy" ] && break
  sleep 5
done
docker compose ps
if [ "$state" != "healthy" ]; then
  echo "!! Backend is '$state'. Logs:"; docker compose logs --tail=80 backend; exit 1
fi

bash "$ROOT/scripts/deploy/check.sh" || true
