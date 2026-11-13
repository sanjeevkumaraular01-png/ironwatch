/**
 * Who made a network card, from the first three bytes of its MAC address (the IEEE OUI).
 *
 * This is a built-in list of the makers that turn up in a data centre: server and BMC boards, network cards,
 * switches, firewalls, power and storage gear, hypervisors. It is not the full IEEE registry (~50 000 entries),
 * so an unknown prefix means "not in the list", not "unknown maker". A MAC with the locally-administered bit set
 * was made up by software (a virtual machine, container, bond or VRRP address) and has no maker.
 */

const VENDORS: Array<[string, string]> = [
  ['Dell', '00:06:5b 00:08:74 00:0b:db 00:0d:56 00:0f:1f 00:11:43 00:12:3f 00:13:72 00:14:22 00:15:c5 00:18:8b 00:19:b9 00:1a:a0 00:1c:23 00:1d:09 00:1e:4f 00:1e:c9 00:21:9b 00:22:19 00:23:ae 00:24:e8 00:25:64 00:26:b9 00:b0:d0 00:c0:4f 10:98:36 14:18:77 14:b3:1f 14:fe:b5 18:66:da 18:a9:9b 18:db:f2 1c:40:24 20:04:0f 24:6e:96 24:b6:fd 28:f1:0e 34:17:eb 34:48:ed 44:a8:42 4c:76:25 4c:d9:8f 50:9a:4c 54:9f:35 5c:26:0a 5c:f9:dd 6c:2b:59 70:b5:e8 74:86:7a 74:e6:e2 78:2b:cb 78:45:c4 84:2b:2b 84:8f:69 8c:ec:4b 90:b1:1c 98:90:96 a4:4c:c8 a4:ba:db b0:83:fe b4:45:06 b8:2a:72 b8:ac:6f bc:30:5b c4:5a:b1 c8:1f:66 d0:67:e5 d0:8e:79 d0:94:66 d4:ae:52 d4:be:d9 e0:d8:48 e4:43:4b e4:f0:04 ec:f4:bb f0:1f:af f4:8e:38 f8:b1:56 f8:bc:12 f8:db:88'],
  ['Dell (Force10)', '00:01:e8'],
  ['HPE / HP', '00:17:a4 00:1c:c4 00:1e:0b 00:21:5a 00:22:64 00:23:7d 00:24:81 00:25:b3 00:26:55 00:9c:02 00:fd:45 10:1f:74 10:60:4b 14:02:ec 1c:98:ec 1c:c1:de 28:92:4a 2c:23:3a 2c:27:d7 2c:44:fd 2c:59:e5 2c:76:8a 30:8d:99 30:e1:71 38:63:bb 38:ea:a7 3c:4a:92 3c:a8:2a 3c:d9:2b 40:a8:f0 48:0f:cf 48:df:37 5c:8a:38 5c:b9:01 6c:3b:e5 6c:c2:17 70:10:6f 78:ac:c0 78:e3:b5 78:e7:d1 80:c1:6e 80:ce:62 88:51:fb 8c:dc:d4 94:18:82 94:40:c9 94:57:a5 98:4b:e1 98:f2:b3 9c:8e:99 9c:b6:54 a0:1d:48 a0:2b:b8 a0:48:1c a0:b3:cc a0:d3:c1 a4:5d:36 ac:16:2d b0:5a:da b4:99:ba b4:b5:2f b8:af:67 c4:34:6b c8:cb:b8 c8:d3:ff c8:d9:d2 cc:3e:5f d0:7e:28 d0:bf:9c d4:85:64 d4:c9:ef d8:94:03 d8:9d:67 dc:4a:3e e4:11:5b e8:39:35 e8:f7:24 ec:8e:b5 ec:9a:74 ec:b1:d7 ec:eb:b8 f0:62:81 f0:92:1c f4:03:43 f4:ce:46 fc:15:b4 fc:3f:db'],
  ['HPE Aruba', '00:0b:86 00:1a:1e 00:24:6c 04:bd:88 18:64:72 24:de:c6 40:e3:d6 6c:f3:7f 84:d4:7e 94:b4:0f 9c:1c:12 a8:bd:27 ac:a3:1e b4:5d:50 d8:c7:c8 f0:5c:19'],
  ['Supermicro', '00:25:90 00:30:48 0c:c4:7a 3c:ec:ef 7c:c2:55 ac:1f:6b'],
  ['Lenovo', '08:94:ef 28:d2:44 48:2a:e3 50:7b:9d 54:ab:3a 7c:d3:0a 98:fa:9b a4:8c:db'],
  ['IBM', '00:04:ac 00:09:6b 00:11:25 00:14:5e 00:1a:64 00:21:5e 34:40:b5 40:f2:e9 5c:f3:fc 6c:ae:8b 74:99:75 e4:1f:13 fc:cf:62'],
  ['Gigabyte', '00:0d:61 00:14:85 00:16:e6 00:1d:7d 00:1f:d0 00:20:ed 00:24:1d 08:bf:b8 18:c0:4d 1c:6f:65 40:b0:76 50:e5:49 6c:f0:49 74:d4:35 90:2b:34 94:de:80 b4:2e:99 e0:d5:5e fc:aa:14'],
  ['ASRock', '00:25:22 10:ff:e0 70:85:c2 9c:6b:00 a8:a1:59 bc:5f:f4 d0:50:99'],
  ['ASUS', '00:1f:c6 04:92:26 08:60:6e 10:7b:44 14:da:e9 1c:87:2c 2c:56:dc 30:5a:3a 38:d5:47 40:16:7e 50:46:5d 54:04:a6 60:45:cb 70:4d:7b 74:d0:2b 88:d7:f6 ac:22:0b b0:6e:bf bc:ae:c5 c8:60:00 d8:50:e6 e0:3f:49 e0:cb:4e f0:2f:74 f4:6d:04 fc:34:97'],
  ['MSI', '00:16:17 00:19:db 00:1d:92 00:21:85 00:24:21 30:9c:23 40:61:86 44:8a:5b 4c:cc:6a 8c:89:a5 d8:bb:c1'],
  ['Tyan', '00:e0:81'],
  ['Quanta / QCT', '00:16:36 00:1e:68 00:23:8b 00:26:9e 00:c0:9f 08:9e:01 2c:60:0c'],
  ['Inspur', '6c:92:bf'],
  ['Fujitsu', '00:19:99 00:30:05 90:1b:0e'],
  ['Oracle / Sun', '00:03:ba 00:10:e0 00:14:4f 00:21:28'],
  ['Intel', '00:02:b3 00:03:47 00:04:23 00:07:e9 00:0e:0c 00:13:20 00:15:17 00:1b:21 00:1e:67 00:90:27 00:a0:c9 00:aa:00 00:d0:b7 3c:fd:fe 40:a6:b7 68:05:ca 90:e2:ba a0:36:9f b4:96:91'],
  ['NVIDIA / Mellanox', '00:02:c9 00:25:8b 04:3f:72 0c:42:a1 1c:34:da 24:8a:07 50:6b:4b 7c:fe:90 94:6d:ae 98:03:9b a0:88:c2 b8:59:9f b8:ce:f6 e4:1d:2d ec:0d:9a f4:52:14'],
  ['Broadcom', '00:05:b5 00:0a:f7 00:10:18'],
  ['Chelsio', '00:07:43'],
  ['Solarflare', '00:0f:53'],
  ['Emulex', '00:00:c9 00:90:fa'],
  ['QLogic', '00:0e:1e 00:1b:32 00:c0:dd'],
  ['Realtek', '00:e0:4c'],
  ['Arista', '00:1c:73 28:99:3a 2c:dd:e9 44:4c:a8 74:83:ef 98:5d:82 c0:d6:82 fc:bd:67'],
  ['Cisco', '00:00:0c 00:1a:a1 00:1b:54 00:1e:f7 00:22:55 00:23:04 00:24:97 00:25:45 00:26:0b 58:8d:09 64:f6:9d 68:bd:ab 70:ca:9b 88:f0:31 a0:cf:5b b4:a4:e3 c8:4c:75 cc:46:d6 f4:cf:e2 f8:66:f2'],
  ['Juniper', '00:05:85 00:10:db 00:12:1e 00:14:f6 00:17:cb 00:19:e2 00:1b:c0 00:1d:b5 00:1f:12 00:21:59 00:22:83 00:23:9c 00:24:dc 00:26:88 28:8a:1c 2c:21:72 3c:61:04 40:71:83 54:1e:56 5c:5e:ab 64:87:88 78:19:f7 80:71:1f 84:18:88 84:b5:9c 88:a2:5e 88:e0:f3 9c:cc:83 a8:d0:e5 ac:4b:c8 b0:c6:9a cc:e1:7f d4:04:ff dc:38:e1 ec:13:db ec:3e:f7 f0:1c:2d f4:a7:39 f4:b5:2f f8:c0:01'],
  ['Brocade', '00:05:1e 00:24:38 00:27:f8 74:8e:f8 c4:f5:7c'],
  ['Extreme Networks', '00:04:96 00:e0:2b'],
  ['Edgecore / Accton', '00:10:b5 70:72:cf'],
  ['Huawei', '00:18:82 00:1e:10 00:25:9e 00:9a:cd 00:e0:fc 04:f9:38 10:47:80 24:69:a5 28:6e:d4 48:46:fb 4c:1f:cc 54:89:98 5c:63:bf 70:72:3c 78:d7:52 80:fb:06 88:53:d4 8c:34:fd c8:d1:5e d4:6a:a8 e4:68:a3 f4:c7:14'],
  ['Ubiquiti', '00:15:6d 00:27:22 04:18:d6 18:e8:29 24:5a:4c 24:a4:3c 44:d9:e7 68:72:51 68:d7:9a 70:a7:41 74:83:c2 74:ac:b9 78:8a:20 80:2a:a8 ac:8b:a9 b4:fb:e4 d0:21:f9 dc:9f:db e0:63:da f0:9f:c2 f4:92:bf fc:ec:da'],
  ['MikroTik', '00:0c:42 08:55:31 18:fd:74 2c:c8:1b 48:8f:5a 4c:5e:0c 64:d1:54 6c:3b:6b 74:4d:28 78:9a:18 b8:69:f4 c4:ad:34 cc:2d:e0 d4:ca:6d dc:2c:6e e4:8d:8c'],
  ['Fortinet', '00:09:0f 04:d5:90 08:5b:0e 70:4c:a5 90:6c:ac e8:1c:ba'],
  ['Palo Alto Networks', '00:1b:17 08:30:6b 58:49:3b 84:d4:12 b4:0c:25 d4:f4:be'],
  ['Check Point', '00:1c:7f'],
  ['Sophos', '00:1a:8c'],
  ['F5', '00:01:d7 00:23:e9 00:94:a1'],
  ['APC / Schneider', '00:c0:b7 28:29:86'],
  ['Raritan', '00:0d:5d'],
  ['Avocent / Vertiv', '00:e0:86'],
  ['Advantech', '00:0b:ab'],
  ['NetApp', '00:a0:98 d0:39:ea'],
  ['Dell EMC', '00:60:16'],
  ['Pure Storage', '24:a9:37'],
  ['Nutanix', '50:6b:8d'],
  ['Synology', '00:11:32'],
  ['QNAP', '00:08:9b 24:5e:be'],
  ['VMware', '00:05:69 00:0c:29 00:1c:14 00:50:56'],
  ['QEMU / KVM', '52:54:00'],
  ['Proxmox', 'bc:24:11'],
  ['Xen', '00:16:3e'],
  ['Microsoft Hyper-V', '00:15:5d'],
  ['VirtualBox', '08:00:27'],
  ['Parallels', '00:1c:42'],
  ['Raspberry Pi', '28:cd:c1 2c:cf:67 b8:27:eb d8:3a:dd dc:a6:32 e4:5f:01'],
];

const BY_PREFIX = new Map<string, string>();
for (const [name, list] of VENDORS) for (const p of list.split(' ')) BY_PREFIX.set(p, name);

/** Maker of the card with this MAC ("aa:bb:cc:dd:ee:ff"), or null when the prefix is not in the built-in list. */
export function macVendor(mac: string): string | null {
  const m = mac.toLowerCase().replace(/[^0-9a-f]/g, '');
  if (m.length !== 12) return null;
  const prefix = m.slice(0, 6).match(/../g)!.join(':');
  const known = BY_PREFIX.get(prefix);
  if (known) return known;
  // Second-lowest bit of the first byte = locally administered: software chose this address
  if (parseInt(m.slice(0, 2), 16) & 0x02) return 'virtual (locally administered)';
  return null;
}

/** How many prefixes the list knows, for the UI's "from a list of N makers" note. */
export const OUI_VENDOR_COUNT = VENDORS.length;
