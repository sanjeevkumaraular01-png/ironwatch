# A domain in front of IronWatch when another nginx already owns ports 80/443

`PRODUCTION.md` describes the normal setup: IronWatch's own nginx listens on 80/443 and its
certbot container fetches the certificate. On a VPS that already runs other sites on 80/443
through the **host** nginx (apt package, `systemctl status nginx`), IronWatch stays on
8080/8443 with its self-signed certificate and the host nginx fronts it on the real domain.
That is how `ironwatch.webyne.com` was set up on the lab VPS on 2026-11-23.

## 1. DNS

One A record, no CDN proxy (Cloudflare "DNS only"), no AAAA unless the VPS has IPv6:

| Type | Name | Value | TTL |
|------|------|-------|-----|
| A | `ironwatch` | VPS public IP | 300 |

Check from anywhere: `nslookup ironwatch.webyne.com`.

## 2. Host nginx site

`/etc/nginx/sites-available/ironwatch.webyne.com` (written as HTTP only; certbot adds TLS):

```nginx
map $http_upgrade $iw_connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 80;
    listen [::]:80;
    server_name ironwatch.webyne.com;

    client_max_body_size 0;          # firmware / ISO uploads
    proxy_request_buffering off;

    location / {
        proxy_pass https://127.0.0.1:8443;   # IronWatch's own nginx (self-signed, not verified)
        proxy_http_version 1.1;

        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $remote_addr;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Forwarded-Host  $host;

        proxy_set_header Upgrade    $http_upgrade;          # socket.io, /agent/ws, KVM, console
        proxy_set_header Connection $iw_connection_upgrade;
        proxy_read_timeout 86400s;
        proxy_send_timeout 86400s;
        proxy_buffering off;                                # SSE and downloads
    }
}
```

`X-Forwarded-For` is set to `$remote_addr` on purpose: the client cannot smuggle its own
header. IronWatch's nginx appends `127.0.0.1`, and the backend's
`trust proxy = loopback, uniquelocal` skips both hops and sees the real client address
(trusted IPs, rate limits, audit log).

Enable and get the certificate (as root):

```bash
ln -sf /etc/nginx/sites-available/ironwatch.webyne.com /etc/nginx/sites-enabled/ironwatch.webyne.com
nginx -t && systemctl reload nginx
certbot --nginx -d ironwatch.webyne.com --redirect -n
nginx -t && systemctl reload nginx
```

certbot rewrites the file: TLS listeners with `/etc/letsencrypt/live/ironwatch.webyne.com/`
and an HTTP→HTTPS redirect. Renewal is the host's `certbot.timer`; nothing in IronWatch
takes part.

## 3. IronWatch `.env`

Only one value changes, then `docker compose up -d backend`:

| Variable | Value | Why |
|----------|-------|-----|
| `FRONTEND_URL` | `https://ironwatch.webyne.com` | Becomes `APP_URL` (invite links, push links, portal links, the TLS checklist item) and `CORS_ORIGIN`. One URL only, no comma list, because `APP_URL` must be a single address. |

These stay on the IP on purpose:

| Variable | Stays | Why |
|----------|-------|-----|
| `BACKEND_PUBLIC_URL` | `https://<ip>:8443` | BMCs fetch firmware images and virtual-media ISOs from here; most BMCs have no DNS. |
| `DOMAIN`, `TLS_*` | IP | IronWatch's own nginx and its self-signed certificate are internal now. |
| `HSTS_MAX_AGE` | `0` | The BMC web console is still `https://ironwatch.webyne.com:9443` with the self-signed certificate. HSTS applies per host name (all ports), so enabling it would make browsers refuse the console. |
| DC agent `IRONWATCH_URL` | `https://127.0.0.1:8443` | Same host; nothing to change. For agents elsewhere use the domain. |

The old `https://<ip>:8443` keeps working (IronWatch's nginx is `default_server`).

## 4. Checks after the switch

```bash
echo | openssl s_client -connect ironwatch.webyne.com:443 -servername ironwatch.webyne.com 2>/dev/null | openssl x509 -noout -issuer -enddate
curl -sI http://ironwatch.webyne.com/ | head -1                                  # 301 to https
curl -s https://ironwatch.webyne.com/api/v1/health
curl -s "https://ironwatch.webyne.com/socket.io/?EIO=4&transport=polling" | head -c 40   # 0{"sid":...
```

Then in the browser: login, a server page (live sensors come over socket.io), a KVM session
(WebSocket), and Settings → Health checklist (TLS item green).

## 5. Later: console on its own name

To lose the self-signed warning on BMC web consoles: DNS `console.ironwatch.webyne.com` → VPS,
a second host nginx server block proxying to `https://127.0.0.1:9443` with the same WebSocket
headers, `certbot --nginx -d console.ironwatch.webyne.com`, and
`BMC_CONSOLE_PUBLIC_URL=https://console.ironwatch.webyne.com` in `.env`. After that
`HSTS_MAX_AGE` can be raised.
