import { build } from 'esbuild';
import { isBuiltin } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const dist = realpathSync('dist');
const result = await build({
  entryPoints: ['src/mcp-serve.ts'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node24',
  define: { __PORTA_CLI_VERSION__: JSON.stringify(JSON.parse(readFileSync('package.json', 'utf8')).version) },
  legalComments: 'eof',
  outfile: path.join(dist, 'mcp-serve.js'),
  metafile: true,
  write: false,
});
const [output] = Object.values(result.metafile.outputs);
if (output.imports.some((i) => !isBuiltin(i.path)))
  throw Error('External runtime dependency in the MCP bundle');
const packages = new Map();
for (const name of Object.keys(output.inputs)) {
  if (!name.replaceAll('\\', '/').includes('node_modules/') || !output.inputs[name].bytesInOutput) continue;
  for (let dir = path.dirname(realpathSync(name)); ; dir = path.dirname(dir)) {
    const file = path.join(dir, 'package.json');
    if (existsSync(file)) {
      const manifest = JSON.parse(readFileSync(file, 'utf8'));
      if (manifest.name && manifest.version) {
        if (packages.has(manifest.name) && packages.get(manifest.name).version !== manifest.version)
          throw Error('Conflicting versions: ' + manifest.name);
        packages.set(manifest.name, { dir, version: manifest.version, license: manifest.license });
        break;
      }
    }
    if (dir === path.dirname(dir)) throw Error('Cannot identify bundled package: ' + name);
  }
}
// Match the fixed license review to esbuild's actual emitted bytes.
const expected = [
  '@modelcontextprotocol/sdk',
  'ajv',
  'ajv-formats',
  'fast-deep-equal',
  'fast-uri',
  'json-schema-traverse',
  'zod',
  'zod-to-json-schema',
];
if (JSON.stringify([...packages.keys()].sort()) !== JSON.stringify(expected))
  throw Error('Review changed MCP runtime packages: ' + [...packages.keys()].sort().join(', '));
const notices = path.join(dist, 'mcp-licenses');
mkdirSync(notices, { recursive: true });
const manifest = [];
for (const name of expected) {
  const { dir, version, license } = packages.get(name);
  const file = readdirSync(dir).find((n) => /^licen[cs]e(?:\.(?:txt|md))?$/i.test(n));
  if (!file) throw Error('Missing license: ' + name);
  const bytes = readFileSync(path.join(dir, file));
  const relative = 'mcp-licenses/' + name.replaceAll('/', '-').replace('@', '') + '-LICENSE.txt';
  writeFileSync(path.join(dist, relative), bytes);
  manifest.push({
    name,
    version,
    license,
    path: relative,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  });
}
writeFileSync(path.join(dist, 'mcp-dependencies.json'), JSON.stringify(manifest, null, 2) + '\n');
writeFileSync(path.join(dist, 'mcp-serve.js'), result.outputFiles[0].contents);
