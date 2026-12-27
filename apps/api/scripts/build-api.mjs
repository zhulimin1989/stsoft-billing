/**
 * Build the API with the project's TypeScript 7 compiler directly.
 *
 * @nestjs/cli 12.x still relies on the classic TypeScript JS compiler API for
 * `nest build` / `nest start`, so the build and watch scripts invoke tsc/Node
 * directly and copy the invoice assets that nest-cli.json used to copy.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const apiRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const distRoot = join(apiRoot, 'dist');

rmSync(distRoot, { recursive: true, force: true });

const typescriptRoot = dirname(require.resolve('typescript/package.json'));
const tscBin = join(typescriptRoot, 'bin', 'tsc');
const result = spawnSync(process.execPath, [tscBin, '-p', 'tsconfig.build.json'], {
  cwd: apiRoot,
  stdio: 'inherit',
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);

const assetsSource = join(apiRoot, 'src', 'invoice', 'assets');
const assetsTarget = join(distRoot, 'invoice', 'assets');
if (existsSync(assetsSource)) {
  cpSync(assetsSource, assetsTarget, { recursive: true });
}
