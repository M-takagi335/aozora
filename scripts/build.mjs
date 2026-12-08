import { execFileSync } from 'node:child_process';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const upstream = 'https://github.com/aozorahack/aozorabunko_text.git';
const output = 'dist';
const full = process.env.AOZORA_FULL_DATA !== '0';
let temporary;

await rm(output, { recursive: true, force: true });
await cp('public', output, { recursive: true, filter: source => !full || source !== join('public', 'data') });

if (full) {
  try {
    let mirror = process.env.AOZORA_MIRROR;
    if (!mirror) {
      temporary = await mkdtemp(join(tmpdir(), 'hitofumi-'));
      mirror = join(temporary, 'mirror');
      execFileSync('git', ['clone', '--depth', '1', upstream, mirror], { stdio: 'inherit' });
    }
    const args = ['scripts/import.mjs', '--mirror', mirror, '--out', join(output, 'data')];
    if (process.env.AOZORA_CATALOG) args.push('--catalog', process.env.AOZORA_CATALOG);
    execFileSync(process.execPath, args, { stdio: 'inherit' });
  } finally {
    if (temporary) await rm(temporary, { recursive: true, force: true });
  }
}
