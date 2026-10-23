# IronWatch — kal ka work plan

Kaun karega: **Aap** = aap / aapke admin · **Network** = network / VMware team · **Main** = Claude

## A. Subah sabse pehle (blockers)

| # | Kaam | Kaun | Kyun |
|---|------|------|------|
| 1 | VPS ka BMC network card (Network adapter 2, BMC VLAN, IP **10.12.12.250/16**) wapas lagana | Network | Iske bina Sector 80 ka koi server ya switch nahi dikhega. Abhi har BMC request 24 sec tak latak kar fail hoti hai (live log mein 1093 baar) |
| 2 | Ek Arista switch par read-only eAPI user (`role network-operator`) + `management api http-commands`, aur us switch ka management IP | Network | Switch monitoring ka test |
| 3 | EasyDCIM se **Sec80 servers** ki export (Devices → Servers, Location = Sec80) aur **Network devices** ki export | Aap | Sector 80 inventory (CTO sir ka kaam) |
| 4 | Confirm karna: IronWatch ka "WDC-80" = Sector 80 | Aap | Sahi location mein import |
| 5 | GitHub par 46 commits push karne ki "haan" | Aap | Code abhi sirf laptop aur VPS par hai |

## B. Security (pehle din)

| # | Kaam | Kaun |
|---|------|------|
| 6 | SSH: sirf key se login, root login band, fail2ban chalu, ufw firewall (22 sirf office IP se, 8080 aur 9443 band) — commands Main dungi | Main likhungi, Aap chalayenge (sudo) |
| 7 | Owners/admins ke liye 2-step sign-in zaroori karne ki setting | Main |
| 8 | Attack alerts Telegram/WhatsApp par (IP block, naye IP se admin login, API key galat jagah se) | Main |
| 9 | IronWatch band ho to alert (bahar se har 5 min check) | Main |
| 10 | npm/Docker packages ki kamzori jaanch + aaj tak ke code ka security review | Main |
| 11 | R620 iDRAC (163.227.190.230) mein IP Blocking: sirf IronWatch VPS ka IP | Network |
| 12 | Admin accounts par 2-step sign-in on (Settings → My account) | Aap |

## C. CTO sir ka kaam: Sector 80 inventory

| # | Kaam | Kaun |
|---|------|------|
| 13 | EasyDCIM export ko IronWatch import format mein badalna | Main |
| 14 | Assets → Import, BMC username/password ek baar daalna (read-only BMC user kaafi hai) | Aap |
| 15 | Inventory → Sync all; fail hue servers ki list wajah ke saath | Main |
| 16 | Excel reports (Server, RAM, Storage, Asset register) + rack view → CTO sir ko | Main → Aap |

## D. Speed (software slow kyun lagta hai)

Jaanch ka nateeja: **server bilkul free hai** — load 0.02, 13 GB RAM khaali, database 85 MB, IronWatch ka jawab 8–18 ms. Slow lagne ki wajah hardware nahi:
- Pahunch se bahar BMC (10.12.14.203) par har request 24 sec wait karke fail hoti hai
- iDRAC7 khud slow hai (15–40 sec har reading)

| # | Kaam | Kaun |
|---|------|------|
| 17 | BMC unreachable ho to 2–3 sec mein saaf error ("agent ki machine par is network ka card nahi"), 24 sec wait nahi | Main |
| 18 | Circuit breaker: jo BMC lagatar fail ho, uspar 2 min live calls band; last-known data turant dikhe | Main |
| 19 | Pages pehle saved data turant dikhayein, BMC se nayi reading peeche se aaye (power, sensors, hardware) | Main |
| 20 | Power on/off turant "bhej diya" bole, result baad mein live update ho | Main |
| 21 | Live updates WebSocket se (refresh ki zaroorat nahi) | Main |

## E. Addons (aage)

1. **Switch monitoring (Arista eAPI):** ports, kaun server kis port par (LLDP), har port ka traffic aur monthly TB, temperature, fans, PSU
2. **Bandwidth billing:** customer-wise traffic, 95th percentile
3. **EasyDCIM import:** 189 devices, 273 clients, orders — ek baar mein (EasyDCIM API key chahiye)
4. **OS reinstall:** virtual media se Ubuntu / Rocky / Windows / Proxmox, portal se customer bhi kar sake
5. **PDU power** (APC/Raritan SNMP)
6. **Maintenance windows:** us samay alerts band
7. **Disk failure se pehle chetavni** (SMART / predictive failure)
8. **Firmware update scheduler** (raat mein, ek-ek karke)
9. **Two-person approval:** critical server power off ke liye doosre admin ki haan
10. **Customer portal plus:** bandwidth graph, rescue mode, reinstall, rDNS
11. **Status page** customers ke liye
12. **Mobile app (PWA) + push alerts**
13. **AI assistant:** "Sector 80 mein kaun se server ki disk kharab hone wali hai?" jaise sawaal seedhe IronWatch se

## F. Advanced / tech UI

1. **NOC wall mode:** TV par full-screen, apne aap ghoomti screens (locations, alerts, power)
2. **Data center floor map:** racks ka 2D/3D naksha, temperature aur power ka heatmap
3. **Network topology map:** switch → port → server (LLDP se apne aap)
4. **Live sparklines:** har server ke paas power / temperature ki chhoti live graph
5. **Real-time everywhere:** WebSocket se badlav turant, skeleton loaders, optimistic actions
6. **Keyboard shortcuts** + command palette mein actions (jaise "power off GPU-07")
7. **Notification center:** saare alerts aur jobs ek jagah
8. **Bulk actions:** 50 servers chun kar ek saath sync / tag / password rotate

## G. Server kaunsa lein

Abhi ka VPS (8 vCPU, 16 GB RAM, 394 GB disk) **zaroorat se zyada** hai — 5% CPU aur 3 GB RAM use ho raha hai. Bada server lene se speed nahi badhegi (wajah upar section D mein hai).

**Sujhav:** naya server kharidne ke bajaye IronWatch ko **apne hi data center (Sector 80) mein ek alag VM** par chalayein:
- BMC network seedha mil jayega (aaj wali NIC dikkat khatam)
- BMC tak latency sabse kam
- SecureEndpoint ke saath share nahi (security ke liye alag hona achha)

VM spec, ~200–500 servers tak:

| Cheez | Spec |
|-------|------|
| CPU | 8 vCPU |
| RAM | 32 GB |
| Disk | 2 × 500 GB NVMe (RAID 1) |
| Network | 2 NIC: public / management + BMC VLAN |
| OS | Ubuntu 24.04 LTS |

1000+ servers ho jayein to: 16 vCPU, 64 GB RAM, aur database alag VM par.

Saath mein ek **chhota doosra server / cloud storage**, alag jagah: offsite backup aur bahar se monitoring ke liye.

## H. High-graphics UI (aapki pasand: teeno ka mix)

| Hissa | Look | Kya hoga |
|-------|------|----------|
| Rozana ke pages (Assets, Orders, Customers, Settings) | **Premium clean** | Smooth animations, soft glass panels, depth aur shadows, bade saaf fonts, skeleton loading |
| Dashboard aur NOC wall (TV) | **Holographic / sci-fi** | Neon glow, animated grid background, glass panels, live data streams, radar-style scan, glowing live charts, alerts par pulse |
| Locations | **3D data center** | Three.js se asli 3D racks: ghuma kar dekhna, har server LED ki tarah chamakta hai (hara = online, laal = down), temperature / power heatmap, server par click karo to uska page khule |

Kaise banayenge (ek-ek karke, har step live):
1. Design system: naye colours, glow, glass, animation rules — ek jagah, poore app mein ek jaisa
2. Dashboard holographic + TV ke liye NOC wall mode
3. Locations mein 3D data center view (rack view ke saath 2D/3D switch)
4. Baaki pages premium clean look mein
5. Speed ka dhyan: 3D sirf zaroorat par load hoga, purane / kamzor laptop par apne aap halka mode

## I. Backup server (IronWatch ka saara data, ek jagah)

**Abhi:** database ka backup roz ek baar, 14 din ka, **usi VPS par**. VPS gaya to backup bhi gaya.

**Kya backup hoga:**
- Database (servers, customers, orders, IPAM, password vault, audit log) — **har 6 ghante**
- KVM recordings, uploads, nginx / certificate config — roz
- `.env` secrets, khaas kar **ENCRYPTION_KEY** — iske bina vault ke BMC passwords wapas nahi khulenge. Ek copy password manager mein bhi offline rakhni hai

**Kaise (safe tareeka):**
- Backup server **doosre data center** mein ho (jaise Mumbai ya Chennai), IronWatch wale DC mein nahi
- **restic** se: encrypted, sirf badla hua data jaata hai (dedup)
- **Append-only:** IronWatch backup *bhej* sakta hai par *mita nahi* sakta — ransomware ya hacker IronWatch tak pahunch bhi jaye to backup safe rahe
- Retention: 7 roz ke, 4 hafte ke, 12 mahine ke
- Mahine mein ek baar **apne aap restore drill** — backup server par restore karke check ki data sahi hai

**Nateeja:** zyada se zyada 6 ghante ka data jaa sakta hai; IronWatch naye server par ~30 minute mein wapas.

**Backup server spec:**

| Cheez | Spec |
|-------|------|
| CPU | 2 vCPU |
| RAM | 4 GB |
| Disk | 1 TB (RAID 1) |
| OS | Ubuntu 24.04, sirf SSH key login |
| Jagah | Doosra Webyne DC (Mumbai / Chennai) — ya cloud (Backblaze B2 / AWS S3 Mumbai) |

| # | Kaam | Kaun |
|---|------|------|
| 22 | Doosre DC mein backup VM dena (IP + SSH access) | Webyne / Network |
| 23 | restic + append-only backup setup, har 6 ghante ka schedule | Main |
| 24 | Tools page par "aakhri backup kab hua", aur 26 ghante purana ho to alert | Main |
| 25 | Mahine ka automatic restore drill + restore karne ki guide | Main |
| 26 | ENCRYPTION_KEY aur secrets ki ek offline copy password manager mein | Webyne |
