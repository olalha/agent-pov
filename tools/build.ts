// Build what a release ships: the page (web/dist) and the server as JavaScript (dist/), with the files
// the server reads at run time (the personalities, the config) beside it. `npm pack` runs it.
//   node tools/build.ts
import { execFileSync } from 'node:child_process';
import { rmSync, cpSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const run = (cmd: string, args: string[], cwd = ROOT) => execFileSync(cmd, args, { cwd, stdio: 'inherit' });

rmSync(join(ROOT, 'dist'), { recursive: true, force: true });
run('npx', ['tsc', '-p', 'tsconfig.build.json']);
cpSync(join(ROOT, 'src/config'), join(ROOT, 'dist/config'), { recursive: true });
cpSync(join(ROOT, 'src/director/personas'), join(ROOT, 'dist/director/personas'), { recursive: true });
if (!existsSync(join(ROOT, 'web/node_modules'))) run('npm', ['ci', '--no-audit', '--no-fund'], join(ROOT, 'web'));
run('npx', ['vite', 'build', '--logLevel', 'warn'], join(ROOT, 'web'));
console.log('built: dist/ (the server) and web/dist/ (the page)');
