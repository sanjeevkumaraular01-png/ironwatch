# WHMCS and the integration API

IronWatch connects to WHMCS (or any billing system or script) through **API keys**. A key can do only what
you tick, can be tied to one customer, can be limited to your billing server's IP, and can expire. The key
is shown once; IronWatch stores only its SHA-256 fingerprint. Every change a key makes is in the audit log
with the key's name.

## 1. Make a key

IronWatch → **Integrations** → **New API key**

| Permission     | Lets the key…                                                    |
| -------------- | ---------------------------------------------------------------- |
| Read servers   | list servers, read status, power state and monthly uptime        |
| Power          | power on, power off, restart                                     |
| Console links  | create 5-minute browser console links                            |
| Provisioning   | assign a server to a client, suspend, unsuspend, terminate       |
| Portal sign-in | create one-time portal sign-in links for signed-in billing users |

For WHMCS tick all five, choose **All servers**, and put the WHMCS server's public IP under "Only from these
IPs". Creating a key asks for your own password (and 2-step code), because a key acts without a person.

A key stops working at once when it is revoked, when it expires, or when the admin who made it is no longer
an owner or admin.

## 2. Install the module

Download `ironwatch.php` from the Integrations page and copy it to:

```
<whmcs>/modules/servers/ironwatch/ironwatch.php
```

## 3. Add the server in WHMCS

System Settings → Servers → Add New Server, module **IronWatch (Webyne)**:

| Field       | Value                                                              |
| ----------- | ------------------------------------------------------------------ |
| Hostname    | your IronWatch address, e.g. `ironwatch.example.com` or `163.227.190.66:8443` |
| Password    | the API key (`iwk_…`)                                              |
| Secure      | ticked                                                             |
| Access Hash | empty with a real certificate; see below for a self-signed one     |

Press **Test Connection**; it also tells you if the key is missing a permission.

### Self-signed certificate (no domain yet)

WHMCS refuses a self-signed certificate, rightly. Instead of switching checks off, pin IronWatch's key: run
this on any Linux machine and paste the output into **Access Hash**:

```bash
openssl s_client -connect 163.227.190.66:8443 -servername 163.227.190.66 </dev/null 2>/dev/null | openssl x509 -pubkey -noout | openssl pkey -pubin -outform der | openssl dgst -sha256 -binary | base64 | sed 's#^#sha256//#'
```

The module then talks only to a server holding exactly that key. When the certificate is renewed with a new
key, update the pin. With a domain and Let's Encrypt, leave Access Hash empty.

## 4. Product and services

- Product → Module Settings → module **IronWatch (Webyne)**. Options: power off on suspend, power off on
  terminate, client power buttons, client console button.
- Product → Custom Fields → add **IronWatch Server ID** (text, admin only). For each order paste the server's
  ID from the IronWatch asset page (Overview → IronWatch ID, with a copy button). Without it the module looks
  the server up by the service's Dedicated IP.

## What happens

| WHMCS                     | IronWatch                                                                                     |
| ------------------------- | --------------------------------------------------------------------------------------------- |
| Create                    | finds or creates the customer by WHMCS client ID, gives them the server and records an order (IronWatch → Orders) linked to the WHMCS service; refuses a server that belongs to another customer |
| Suspend (unpaid)          | the client still sees the server but cannot power it or open the console; open consoles end; optional power off |
| Unsuspend                 | power and console come back                                                                   |
| Terminate                 | the server is taken away from the customer; optional power off                                |
| Client: Power / Console   | goes through IronWatch; the client never sees the BMC address or password                     |
| Client: Open server panel | one-time sign-in link to the IronWatch customer portal, valid 60 seconds, works once          |

Portal sign-in links work only for portal users of that customer. They never sign in staff, and a portal user
who turned on 2-step sign-in must sign in on the portal directly.

Staff can also suspend or lift a suspension by hand on the asset page (Overview → Billing).

## API for your own scripts

Base URL `https://<ironwatch>/api/v1`, header `X-API-Key: iwk_…` (or `Authorization: Bearer iwk_…`).
User sessions are not accepted on these routes, and keys are not accepted anywhere else.

| Method | Path                                    | Permission     |
| ------ | --------------------------------------- | -------------- |
| GET    | `/integrations/ping`                    | any            |
| GET    | `/integrations/servers?search=&serial=&ip=&clientId=` | Read servers |
| GET    | `/integrations/servers/{id}`            | Read servers   |
| GET    | `/integrations/servers/{id}/power`      | Read servers   |
| GET    | `/integrations/servers/{id}/uptime?month=2026-10` | Read servers |
| POST   | `/integrations/servers/{id}/power` `{"action":"on"\|"off"\|"restart"}` | Power |
| POST   | `/integrations/servers/{id}/console`    | Console links  |
| POST   | `/integrations/provision` `{"serverId","clientId","name","email"}` | Provisioning |
| POST   | `/integrations/servers/{id}/suspend` `{"reason","powerOff"}` | Provisioning |
| POST   | `/integrations/servers/{id}/unsuspend`  | Provisioning   |
| POST   | `/integrations/servers/{id}/terminate` `{"powerOff"}` | Provisioning |
| POST   | `/integrations/sso` `{"clientId","email","name"}` | Portal sign-in |

```bash
curl -s https://ironwatch.example.com/api/v1/integrations/servers -H "X-API-Key: $IRONWATCH_KEY"
```

Answers never include BMC addresses, credentials, agents or notes. Limits: 120 requests a minute per address,
10 a minute for power and console.
