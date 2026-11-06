#!/usr/bin/env node
/**
 * Software bill of materials (CycloneDX 1.5 JSON) for one workspace's production dependencies, read from the
 * root package-lock.json. No dependencies, so it runs anywhere Node runs:
 *   node scripts/security/sbom.mjs apps/backend  > docs/security/sbom-backend.cdx.json
 *   node scripts/security/sbom.mjs apps/frontend > docs/security/sbom-frontend.cdx.json
 * (npm's own `npm sbom` refuses this tree because of pre-existing peer-dependency ranges of @nestjs/* packages.)
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const workspace = process.argv[2];
if (!workspace) {
  console.error('usage: node scripts/security/sbom.mjs <workspace dir, e.g. apps/backend>');
  process.exit(1);
}
const lock = JSON.parse(readFileSync(new URL('../../package-lock.json', import.meta.url), 'utf8'));
const packages = lock.packages ?? {};
const root = packages[workspace];
if (!root) {
  console.error(`workspace ${workspace} not in package-lock.json`);
  process.exit(1);
}

/** Node's resolution: node_modules of the workspace first, then every parent, then the root. */
function resolve(from, name) {
  let dir = from;
  for (;;) {
    const candidate = `${dir ? dir + '/' : ''}node_modules/${name}`;
    if (packages[candidate]) return candidate;
    if (!dir) return null;
    const i = dir.lastIndexOf('/node_modules/');
    dir = i >= 0 ? dir.slice(0, i) : '';
  }
}

const seen = new Map();
const stack = Object.keys(root.dependencies ?? {}).map((name) => ({ from: workspace, name }));
while (stack.length) {
  const { from, name } = stack.pop();
  const path = resolve(from, name);
  if (!path || seen.has(path)) continue;
  const p = packages[path];
  if (p.dev || p.optional && !p.dependencies) continue;
  seen.set(path, { name, version: p.version, resolved: p.resolved, integrity: p.integrity, license: p.license });
  for (const dep of Object.keys({ ...(p.dependencies ?? {}), ...(p.optionalDependencies ?? {}) })) stack.push({ from: path, name: dep });
}

const components = [...seen.values()]
  .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
  .map((c) => ({
    type: 'library',
    'bom-ref': `pkg:npm/${c.name}@${c.version}`,
    name: c.name,
    version: c.version,
    purl: `pkg:npm/${c.name}@${c.version}`,
    ...(c.license && { licenses: [{ license: { id: c.license } }] }),
    ...(c.integrity && c.integrity.startsWith('sha512-') && { hashes: [{ alg: 'SHA-512', content: Buffer.from(c.integrity.slice(7), 'base64').toString('hex') }] }),
  }));

const bom = {
  bomFormat: 'CycloneDX',
  specVersion: '1.5',
  serialNumber: `urn:uuid:${createHash('sha1').update(workspace + JSON.stringify(components)).digest('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, '$1-$2-$3-$4-$5')}`,
  version: 1,
  metadata: {
    timestamp: new Date().toISOString(),
    tools: [{ name: 'scripts/security/sbom.mjs', version: '1' }],
    component: { type: 'application', name: `webyne-ironwatch/${workspace.split('/').pop()}`, version: root.version ?? lock.version ?? '0' },
  },
  components,
};
process.stdout.write(JSON.stringify(bom, null, 2) + '\n');
console.error(`${workspace}: ${components.length} production components`);
