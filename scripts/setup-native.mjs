import { access } from 'node:fs/promises';
import { spawn } from 'node:child_process';

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', shell: process.platform === 'win32' });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve() : reject(new Error(`${command} ${args.join(' ')} failed with exit code ${code}`)));
  });
}
async function exists(path) { try { await access(path); return true; } catch { return false; } }
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
if (!await exists('android')) await run(npx, ['cap', 'add', 'android']);
// iOS platform generation requires macOS tooling (Xcode/CocoaPods). Do not fail
// Android setup on Windows or Linux just because Apple's toolchain is unavailable.
if (process.platform === 'darwin' && !await exists('ios')) await run(npx, ['cap', 'add', 'ios']);
await run(process.execPath, ['scripts/configure-native.mjs']);
await run(npx, ['cap', 'sync']);
await run(process.execPath, ['scripts/configure-native.mjs']);
console.log('RIVL native Android and iOS projects have been generated and synchronized.');
