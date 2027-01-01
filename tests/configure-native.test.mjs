import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const script = fileURLToPath(new URL('../scripts/configure-native.mjs', import.meta.url));
const PRIVACY_URL = 'https://example.test/privacy.html';

/* A deliberately messy generated Android project: health permissions in
 * paired and self-closing shapes, duplicates, one inside <application>,
 * extra plugin permissions, and background-job permissions. */
async function fakeAndroidProject() {
  const root = await mkdtemp(path.join(tmpdir(), 'rivl-configure-'));
  const write = async (relative, content) => {
    const file = path.join(root, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  };
  await write('native/android/MainActivity.kt', '// main\n');
  await write('native/android/RIVLHealthConnectPlugin.kt', '// plugin\n');
  await write('native/android/RIVLSessionStoragePlugin.kt', '// session storage plugin\n');
  await write('android/build.gradle', "buildscript {\n    dependencies {\n    }\n}\n");
  await write('android/app/build.gradle', "apply plugin: 'com.android.application'\ndependencies {\n}\n");
  await write('android/variables.gradle', 'ext {\n    minSdkVersion = 24\n}\n');
  await write('android/app/src/main/AndroidManifest.xml', `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.health.READ_HEART_RATE"></uses-permission>
    <uses-permission android:name="android.permission.health.WRITE_STEPS" />
    <uses-permission android:name="android.permission.health.READ_STEPS" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <uses-permission android:name="com.google.android.gms.permission.ACTIVITY_RECOGNITION" />
    <application android:label="RIVL">
        <uses-permission android:name="android.permission.health.READ_DISTANCE" />
        <activity android:name=".MainActivity" android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
            </intent-filter>
        </activity>
    </application>
    <uses-permission android:name="android.permission.health.READ_STEPS" />
</manifest>
`);
  await write('android/app/src/main/res/values/strings.xml',
    '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <string name="app_name">RIVL</string>\n    <string name="privacy_policy_url"></string>\n</resources>\n');
  return root;
}

async function configure(root) {
  await run(process.execPath, [script], {
    cwd: root,
    env: { ...process.env, RIVL_PRIVACY_URL: PRIVACY_URL }
  });
}

test('configure-native leaves exactly three health permissions outside <application>', async () => {
  const root = await fakeAndroidProject();
  await configure(root);
  await configure(root); // idempotent: a second run must not duplicate anything

  const manifest = await readFile(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
  const health = [...manifest.matchAll(/android\.permission\.health\.([A-Z_]+)/g)].map(m => m[1]);
  assert.deepEqual(health.sort(), ['READ_DISTANCE', 'READ_EXERCISE', 'READ_STEPS']);
  const applicationAt = manifest.indexOf('<application');
  for (const name of ['READ_STEPS', 'READ_DISTANCE', 'READ_EXERCISE']) {
    assert.ok(manifest.indexOf(`android.permission.health.${name}`) < applicationAt, `${name} must be outside <application>`);
  }
  for (const unwanted of ['POST_NOTIFICATIONS', 'ACTIVITY_RECOGNITION']) {
    assert.ok(!manifest.includes(unwanted), `${unwanted} must be pruned`);
  }
  assert.ok(manifest.includes('android.permission.INTERNET'), 'unrelated permissions stay');
  assert.ok(manifest.includes('ACTION_SHOW_PERMISSIONS_RATIONALE'));
  assert.ok(manifest.includes('ViewPermissionUsageActivity'));
  assert.equal(manifest.match(/ViewPermissionUsageActivity/g).length >= 1, true);

  const config = JSON.parse(await readFile(path.join(root, 'android/healthfitness.config.json'), 'utf8'));
  assert.deepEqual(config.permissions, { STEPS: 'Read', DISTANCE: 'Read' });
  assert.equal(config.groupPermissions, undefined);
  assert.equal(config.disableBackgroundJobs, true);
  assert.equal(config.disableReadHealthDataHistory, true);
  assert.equal(config.privacyPolicyUrl, PRIVACY_URL);

  const strings = await readFile(path.join(root, 'android/app/src/main/res/values/strings.xml'), 'utf8');
  assert.ok(strings.includes(`<string name="privacy_policy_url">${PRIVACY_URL}</string>`));
  assert.ok(strings.includes(`<string name="rivl_privacy_policy_url">${PRIVACY_URL}</string>`));
  assert.ok(strings.includes('name="background_notification_title"'));
  assert.ok(strings.includes('name="background_notification_description"'));

  const variables = await readFile(path.join(root, 'android/variables.gradle'), 'utf8');
  assert.match(variables, /minSdkVersion = 26/);
});

test('configure-native dedupes duplicate string resources and stays idempotent', async () => {
  const root = await fakeAndroidProject();
  const stringsPath = path.join(root, 'android/app/src/main/res/values/strings.xml');
  // Shapes left behind by the template, the health-fitness sync hook and
  // earlier runs: empty placeholders (paired and self-closing), stale
  // values, extra attributes, and duplicates of every managed string.
  // Gradle mergeDebugResources fails if any of these is defined twice.
  await writeFile(stringsPath, `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">RIVL</string>
    <string name="privacy_policy_url"></string>
    <string name="rivl_privacy_policy_url">https://old.example/privacy</string>
    <string name="background_notification_title"/>
    <string name="privacy_policy_url">https://old.example/privacy</string>
    <string translatable="false" name="privacy_policy_url" />
    <string name="rivl_privacy_policy_url"></string>
    <string name="background_notification_title">Existing title</string>
    <string name="background_notification_description"></string>
    <string name="background_notification_description">Existing description</string>
    <string name="title_activity_main">RIVL</string>
</resources>
`);
  await configure(root);
  await configure(root); // idempotent: a second run must not duplicate anything

  const strings = await readFile(stringsPath, 'utf8');
  const count = (name) => [...strings.matchAll(new RegExp(`<string\\b[^>]*\\bname\\s*=\\s*"${name}"`, 'g'))].length;
  for (const name of ['rivl_privacy_policy_url', 'privacy_policy_url', 'background_notification_title', 'background_notification_description']) {
    assert.equal(count(name), 1, `${name} must appear exactly once`);
  }
  assert.ok(strings.includes(`<string name="privacy_policy_url">${PRIVACY_URL}</string>`));
  assert.ok(strings.includes(`<string name="rivl_privacy_policy_url">${PRIVACY_URL}</string>`));
  assert.ok(!strings.includes('old.example'), 'stale duplicate values are gone');
  // Existing non-empty notification copy is preserved, not overwritten.
  assert.ok(strings.includes('<string name="background_notification_title">Existing title</string>'));
  assert.ok(strings.includes('<string name="background_notification_description">Existing description</string>'));
  // Unrelated strings are untouched.
  assert.equal(count('app_name'), 1);
  assert.ok(strings.includes('<string name="app_name">RIVL</string>'));
  assert.ok(strings.includes('<string name="title_activity_main">RIVL</string>'));
});

test('configure-native rejects a non-HTTPS privacy URL instead of failing on device', async () => {
  const root = await fakeAndroidProject();
  await assert.rejects(
    run(process.execPath, [script], { cwd: root, env: { ...process.env, RIVL_PRIVACY_URL: 'http://example.test/privacy' } }),
    /RIVL_PRIVACY_URL must be a public HTTPS URL/
  );
});
