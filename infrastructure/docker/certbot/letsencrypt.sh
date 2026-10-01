#!/bin/sh
# Let's Encrypt for Webyne IronWatch, run by the "certbot" compose service
# (enabled with COMPOSE_PROFILES=letsencrypt in .env).
#
# 1. Requests a certificate for $DOMAIN (+ $API_DOMAIN when set) through the
#    webroot that nginx serves at /.well-known/acme-challenge/.
# 2. Copies it to /certs/server.crt + server.key, the files nginx uses.
# 3. Checks for renewal twice a day; nginx reloads itself every 6 hours.
#
# Running this agrees to the Let's Encrypt Subscriber Agreement for LETSENCRYPT_EMAIL.
set -eu

: "${DOMAIN:?Set DOMAIN in .env}"
: "${LETSENCRYPT_EMAIL:?Set LETSENCRYPT_EMAIL in .env}"
LIVE="/etc/letsencrypt/live/ironwatch"

install_cert() {
  cp "$LIVE/fullchain.pem" /certs/server.crt.new
  cp "$LIVE/privkey.pem" /certs/server.key.new
  chmod 600 /certs/server.key.new
  mv /certs/server.crt.new /certs/server.crt
  mv /certs/server.key.new /certs/server.key
  echo "[letsencrypt] $(date '+%F %T') certificate installed for nginx"
}

if [ ! -s "$LIVE/fullchain.pem" ]; then
  set -- -d "$DOMAIN"
  if [ -n "${API_DOMAIN:-}" ] && [ "$API_DOMAIN" != "$DOMAIN" ]; then set -- "$@" -d "$API_DOMAIN"; fi
  # nginx must already answer on port 80 for this host name
  attempt=1
  until certbot certonly --webroot -w /var/www/certbot --cert-name ironwatch "$@" \
        --email "$LETSENCRYPT_EMAIL" --agree-tos --no-eff-email --non-interactive \
        ${LETSENCRYPT_STAGING:+--staging}; do
    if [ "$attempt" -ge 5 ]; then
      echo "[letsencrypt] could not get a certificate. Check that DNS for $* points to this server and port 80 is open." >&2
      echo "[letsencrypt] retrying in 1 hour" >&2
      sleep 3600
      attempt=0
    fi
    attempt=$((attempt + 1))
    sleep 60
  done
fi

install_cert

while true; do
  sleep 12h
  if certbot renew --cert-name ironwatch --webroot -w /var/www/certbot --non-interactive --quiet; then
    install_cert
  fi
done
