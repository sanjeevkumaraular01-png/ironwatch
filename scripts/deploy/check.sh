#!/usr/bin/env bash
# Health report for a running Webyne IronWatch deployment. Exit code 0 = everything OK.
#   bash scripts/deploy/check.sh            (on the server)
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT/infrastructure/docker"
DOMAIN=$(grep '^DOMAIN=' .env 2>/dev/null | cut -d= -f2-)
HTTPS_PORT=$(grep '^HTTPS_PORT=' .env 2>/dev/null | cut -d= -f2-)
BASE="https://${DOMAIN:-localhost}${HTTPS_PORT:+:$HTTPS_PORT}"
fail=0
ok()   { printf '  \033[32mOK\033[0m   %s\n' "$*"; }
bad()  { printf '  \033[31mFAIL\033[0m %s\n' "$*"; fail=1; }
warn() { printf '  \033[33mWARN\033[0m %s\n' "$*"; }

echo "== Containers"
for c in nexusbmc-postgres nexusbmc-redis nexusbmc-backend nexusbmc-frontend nexusbmc-nginx nexusbmc-db-backup; do
  s=$(docker inspect -f '{{.State.Status}}{{if .State.Health}}/{{.State.Health.Status}}{{end}}' "$c" 2>/dev/null || echo missing)
  case "$s" in running/healthy|running) ok "$c ($s)";; *) bad "$c ($s)";; esac
done

echo "== Readiness (database, Redis, queues, WebSocket, BMC polling)"
ready=$(docker exec nexusbmc-backend curl -fs http://localhost:4000/api/v1/health/ready 2>/dev/null)
if [ -n "$ready" ]; then
  echo "$ready" | grep -q '"status":"ok"' && ok "backend ready" || bad "backend degraded: $ready"
  echo "$ready" | sed 's/,"/,\n    "/g' | grep -E '"(ok|workers|migrationsApplied|clients|servers|lastReadingAt|dcAgentsOnline)"' | head -30 | sed 's/^/    /'
else
  bad "backend /health/ready not answering"
fi

echo "== Public endpoints ($BASE)"
code=$(curl -sk -o /dev/null -w '%{http_code}' --resolve "${DOMAIN}:${HTTPS_PORT:-443}:127.0.0.1" "$BASE/login")
[ "$code" = "200" ] && ok "UI /login -> $code" || bad "UI /login -> $code"
code=$(curl -sk -o /dev/null -w '%{http_code}' --resolve "${DOMAIN}:${HTTPS_PORT:-443}:127.0.0.1" "$BASE/api/v1/health")
[ "$code" = "200" ] && ok "API /api/v1/health -> $code" || bad "API -> $code"
code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${HTTP_PORT:-80}/login" -H "Host: ${DOMAIN}")
[ "$code" = "301" ] && ok "HTTP redirects to HTTPS ($code)" || warn "HTTP /login -> $code (expected 301)"
issuer=$(echo | openssl s_client -connect "127.0.0.1:${HTTPS_PORT:-443}" -servername "$DOMAIN" 2>/dev/null | openssl x509 -noout -issuer -enddate 2>/dev/null | tr '\n' ' ')
case "$issuer" in *"Let's Encrypt"*) ok "certificate: $issuer";; "") bad "no certificate served";; *) warn "certificate is not from Let's Encrypt yet: $issuer";; esac

echo "== Not exposed to the internet"
for p in 5432 6379 4000; do
  if ss -ltn 2>/dev/null | awk '{print $4}' | grep -Eq "^(0\.0\.0\.0|\[::\]|\*):$p$"; then bad "port $p listens on all interfaces"; else ok "port $p not public"; fi
done

echo "== Backups"
last=$(ls -1t backups/nexusbmc-*.dump 2>/dev/null | head -1)
[ -n "$last" ] && ok "latest backup: $last ($(du -h "$last" | cut -f1))" || warn "no backup yet (the db-backup service writes one at start and every 24 h)"

exit $fail
