import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import openapiTS, { astToString } from 'openapi-typescript';

const check = process.argv.includes('--check');
const output = execFileSync('bash', ['scripts/cargo.sh', 'run', '--locked', '--quiet', '-p', 'arcavin-api', '--bin', 'export-openapi'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
const schema = JSON.parse(output);
const spec = JSON.stringify(schema, null, 2) + '\n';
const types = '// Generated from Rust via contracts/openapi.json. Do not edit.\n' + astToString(await openapiTS(schema));
for (const [path, content] of [['contracts/openapi.json', spec], ['packages/api-client/src/generated.ts', types]]) {
  if (check) {
    if (readFileSync(path, 'utf8') !== content) throw new Error(`${path} is stale. Run npm run api:generate.`);
  } else writeFileSync(path, content);
}
console.log(check ? 'API artifacts match Rust definitions.' : 'Generated OpenAPI and TypeScript contracts.');
