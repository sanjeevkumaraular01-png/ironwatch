# IP addresses (IPAM)

*IP Addresses* in the sidebar. Your IPv4 blocks, which address belongs to which server or customer, and what is
still free. Module: `apps/backend/src/modules/ipam`, pages `apps/frontend/src/app/(dashboard)/ipam`.

## Where the information comes from

| Source | What it gives | How often |
|---|---|---|
| Servers in IronWatch | the IP and BMC address set on each device are **recorded by themselves** to that device (`auto` records); released again when the device no longer has the address | every 10 min |
| DC agents (1.3+) | the ARP cache of the machine the agent runs on, for its `ALLOW_NETWORKS` | every 5 min |
| Arista switches with an eAPI login | `show ip arp` (address, MAC, port, VLAN) | every 5 min |
| Scans (Discovery) | what answers on a block and what it is (Redfish/IPMI vendor and model) | per block, default every 6 h |
| A person | addresses given to a server / customer or held back (*Give an address*) | — |

ARP entries older than a week no longer count as "in use"; they are kept 30 days for the history.

## Blocks inside blocks

A block can hold child blocks: a `/16` split into `/24`s, or one `/26` added by hand inside a `/24`.

- Adding a block inside one you already manage makes it a child of the **smallest** block that contains it;
  existing blocks inside the new one become its children. Two CIDR blocks are always nested or disjoint, so
  nothing else can happen; the same block twice is refused.
- *Split into blocks* on a block's page cuts it into children of one prefix (at most 256 at a time, so a `/16`
  goes to `/24`s first). Children inherit use, VLAN and location; the parent's gateway stays marked in the
  child that holds it. Ranges an existing child already covers are left alone.
- An address is always recorded in the smallest block that contains it. Giving an address on a parent records
  it in the right child; *next free* on a parent only looks outside its children. When a child is created, the
  parent's records in that range move down to it; when a child is removed, its records (and its own children)
  move up to the parent.
- A child is not scanned on its own (the parent's scan covers it) unless you switch its scan on.
- The parent's counts (given, reserved, free, unknown) include everything inside it. The list page shows the
  tree; a block with more than 12 children starts folded.

## Unknown devices

*IP addresses → Unknown devices*: what answers on the network with **no server behind it**. An address counts
as unknown when it was seen in an ARP table within the last week and is not recorded in any block, not set on
any device as IP or BMC address, not a gateway, and none of the MACs that answered belongs to a server
(its own MAC or a network card from its hardware inventory).

Each row shows the MAC and its maker (from the first three bytes and a built-in list of ~70 data-centre
makers in `oui.ts`: server boards, BMCs, network cards, switches, firewalls, storage, hypervisors; a prefix
that is not in the list shows as unknown maker, a locally-administered MAC as *virtual*), the block it falls
into, what the last scan found at that address, who saw it and when.

Two actions, both for administrators:

- **Add as server** (`POST /ipam/unknown/add`): creates the device in Servers with status Unknown and the tag
  `discovered`, like a scan import. A BMC type, or a server in a *BMC / IPMI* or *Management* block, gets the
  address as its BMC address; the DC agent for the address is picked by its networks. Its address is recorded
  at once. Open it afterwards to add the login.
- **Record as known** (`POST /ipam/unknown/record`): records the address in its block (reserved, or given out,
  optionally to a customer) with a note such as *core switch management*; nothing is added to Servers. Needs a
  managed block that contains the address.

## API

| Route | Role | What |
|---|---|---|
| `GET /ipam/subnets` | all server access | every block with counts, `parentId`, `children`, `childrenPercent` |
| `GET /ipam/subnets/:id` | all server access | one block: parent, children with counts, records (from child blocks too, each with its `subnetId`), grid (≤ 1024 addresses, cells inside a child carry `child`), conflicts, neighbours with maker |
| `POST /ipam/subnets` | admin | add a block (parent found automatically) |
| `POST /ipam/subnets/:id/split` `{ prefix }` | admin | split into children |
| `PATCH` / `DELETE /ipam/subnets/:id` | admin | edit / remove (children and records move up) |
| `POST /ipam/subnets/:id/allocations` | admin | give an address (lands in the smallest block) |
| `DELETE /ipam/subnets/:id/allocations/:allocationId` | admin | release; the path block may be any block above the one holding it |
| `POST /ipam/subnets/:id/record-seen` | admin | record addresses set on servers in this block (outside its children) |
| `GET /ipam/unknown` | all server access | unknown devices |
| `POST /ipam/unknown/add`, `POST /ipam/unknown/record` | admin | see above |
| `GET /ipam/assets/:assetId` | view on the server | the addresses of one server |

Every change is in the audit log (`SUBNET_CREATE`, `SUBNET_SPLIT`, `SUBNET_DELETE`, `IP_ALLOCATE`, `IP_RELEASE`,
`IP_RECORD_SEEN`, and `CREATE` of the asset for *Add as server*).
