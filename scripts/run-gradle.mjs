import { access } from 'node:fs/promises';
import { spawn } from 'node:child_process';

const task = process.argv[2];
if (!['assembleDebug', 'bundleRelease'].includes(task)) {
  throw new Error('Choose assembleDebug or bundleRelease.');
}
const windows = process.platform === 'win32';
const wrapper = windows ? 'gradlew.bat' : './gradlew';
try {
  await access(`android/${wrapper}`);
} catch {
  throw new Error('Android Gradle wrapper not found. Run npm run setup:native first.');
}
await new Promise((resolve, reject) => {
  const child = spawn(wrapper, [task], {
    cwd: 'android',
    stdio: 'inherit',
    shell: windows
  });
  child.on('error', reject);
  child.on('exit', code => code === 0 ? resolve() : reject(new Error(`Gradle ${task} failed with exit code ${code}`)));
});
