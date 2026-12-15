import console from 'node:console';
import { existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const generatedIndex = resolve(rootDir, 'src/generated/models/index.ts');

if (!existsSync(generatedIndex)) {
  console.log('[meet-mesh] Generated API client missing — running `npm run generate:api`...');
  execSync('npm run generate:api', { cwd: rootDir, stdio: 'inherit' });
}
