import { access, copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';

const privacyUrl = (process.env.RIVL_PRIVACY_URL || '').trim().replace(/\/$/, '');
const androidConfig = {
  permissions: { STEPS: 'Read', DISTANCE: 'Read' },
  disableBackgroundJobs: true,
  disableReadHealthDataHistory: true,
  ...(privacyUrl ? { privacyPolicyUrl: privacyUrl } : {})
};

async function exists(path) { try { await access(path); return true; } catch { return false; } }

async function enableKotlin() {
  const rootGroovy = 'android/build.gradle';
  const appGroovy = 'android/app/build.gradle';
  if (await exists(rootGroovy) && await exists(appGroovy)) {
    let root = await readFile(rootGroovy, 'utf8');
    if (!root.includes('kotlin-gradle-plugin')) {
      if (!root.includes('ext.kotlin_version')) root = root.replace('buildscript {', "buildscript {\n    ext.kotlin_version = '2.2.20'");
      root = root.replace(/dependencies\s*\{/, match => `${match}\n        classpath "org.jetbrains.kotlin:kotlin-gradle-plugin:${'${'}kotlin_version${'}'}"`);
      await writeFile(rootGroovy, root);
    }
    let app = await readFile(appGroovy, 'utf8');
    if (!app.includes("org.jetbrains.kotlin.android") && !app.includes("kotlin-android")) {
      app = app.replace(/apply plugin:\s*['"]com.android.application['"]/, match => `${match}\napply plugin: 'org.jetbrains.kotlin.android'`);
      await writeFile(appGroovy, app);
    }
  } else {
    const rootKts = 'android/build.gradle.kts';
    const appKts = 'android/app/build.gradle.kts';
    if (await exists(rootKts) && await exists(appKts)) {
      let root = await readFile(rootKts, 'utf8');
      if (!root.includes('org.jetbrains.kotlin.android')) {
        if (root.includes('plugins {')) root = root.replace('plugins {', 'plugins {\n    id("org.jetbrains.kotlin.android") version "2.2.20" apply false');
        else root = `plugins { id("org.jetbrains.kotlin.android") version "2.2.20" apply false }\n${root}`;
        await writeFile(rootKts, root);
      }
      let app = await readFile(appKts, 'utf8');
      if (!app.includes('org.jetbrains.kotlin.android')) {
        if (app.includes('plugins {')) app = app.replace('plugins {', 'plugins {\n    id("org.jetbrains.kotlin.android")');
        else app = `plugins { id("org.jetbrains.kotlin.android") }\n${app}`;
        await writeFile(appKts, app);
      }
    } else {
      throw new Error('Cannot locate the generated Android Gradle files needed to enable Kotlin for the Health Connect bridge.');
    }
  }
}

async function configureAndroid() {
  if (!await exists('android')) return;
  await writeFile('android/healthfitness.config.json', JSON.stringify(androidConfig, null, 2) + '\n');
  await enableKotlin();

  const sourceDir = 'android/app/src/main/java/com/rivl/app';
  await mkdir(sourceDir, { recursive: true });
  await copyFile('native/android/RIVLHealthConnectPlugin.kt', `${sourceDir}/RIVLHealthConnectPlugin.kt`);
  await copyFile('native/android/MainActivity.kt', `${sourceDir}/MainActivity.kt`);
  await rm(`${sourceDir}/MainActivity.java`, { force: true });

  const gradleFiles = ['android/app/build.gradle.kts', 'android/app/build.gradle'];
  let patchedGradle = false;
  for (const file of gradleFiles) {
    if (!await exists(file)) continue;
    let gradle = await readFile(file, 'utf8');
    const kts = file.endsWith('.kts');
    const deps = kts
      ? '    implementation("androidx.health.connect:connect-client:1.1.0")\n    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")\n'
      : '    implementation "androidx.health.connect:connect-client:1.1.0"\n    implementation "org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2"\n';
    if (!gradle.includes('androidx.health.connect:connect-client')) {
      if (!/dependencies\s*\{/.test(gradle)) throw new Error(`No dependencies block found in ${file}.`);
      gradle = gradle.replace(/dependencies\s*\{/, match => `${match}\n${deps}`);
    }
    await writeFile(file, gradle);
    patchedGradle = true;
    break;
  }
  if (!patchedGradle) throw new Error('Cannot find the generated Android app Gradle file.');

  // Health Connect client requires minSdk 26 (was a workflow sed patch).
  if (await exists('android/variables.gradle')) {
    let vars = await readFile('android/variables.gradle', 'utf8');
    vars = vars.replace(/minSdkVersion\s*=\s*\d+/, 'minSdkVersion = 26');
    await writeFile('android/variables.gradle', vars);
  }
  const manifestPath = 'android/app/src/main/AndroidManifest.xml';
  let manifest = await readFile(manifestPath, 'utf8');
  // Only the three health permissions RIVL needs, outside <application>
  // (READ_STEPS/READ_DISTANCE were workflow sed patches).
  // The plugin sync hook declares every permission on first sync (before its
  // config exists); prune everything RIVL does not use.
  const allowedHealth = ['READ_STEPS', 'READ_DISTANCE', 'READ_EXERCISE'];
  manifest = manifest.replace(/\s*<uses-permission[^>]*android\.permission\.health\.([A-Z_]+)[^>]*\/>/g,
    (m, name) => allowedHealth.includes(name) ? m : '');
  const unwanted = ['POST_NOTIFICATIONS','ACTIVITY_RECOGNITION','FOREGROUND_SERVICE','FOREGROUND_SERVICE_HEALTH','HIGH_SAMPLING_RATE_SENSORS','SCHEDULE_EXACT_ALARM'];
  for (const name of unwanted) {
    manifest = manifest.replace(new RegExp(`\\s*<uses-permission[^>]*android\\.permission\\.${name}[^>]*/>`,'g'), '');
    manifest = manifest.replace(new RegExp(`\\s*<uses-permission[^>]*com\\.google\\.android\\.gms\\.permission\\.${name}[^>]*/>`,'g'), '');
  }
  for (const name of allowedHealth) {
    const perm = `android.permission.health.${name}`;
    if (!manifest.includes(perm)) {
      manifest = manifest.replace('<application', `    <uses-permission android:name="${perm}" />\n    <application`);
    }
  }
  if (!manifest.includes('com.google.android.apps.healthdata')) {
    manifest = manifest.replace('</manifest>', '    <queries>\n        <package android:name="com.google.android.apps.healthdata" />\n    </queries>\n</manifest>');
  }
  if (!manifest.includes('ACTION_SHOW_PERMISSIONS_RATIONALE')) {
    const mainStart = manifest.indexOf('android:name=".MainActivity"');
    const activityEnd = mainStart >= 0 ? manifest.indexOf('</activity>', mainStart) : -1;
    if (activityEnd >= 0) manifest = manifest.slice(0, activityEnd) + `            <intent-filter>\n                <action android:name="androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE" />\n            </intent-filter>\n        ` + manifest.slice(activityEnd);
  }
  if (!manifest.includes('ViewPermissionUsageActivity')) {
    manifest = manifest.replace('</application>', `        <activity-alias\n            android:name="ViewPermissionUsageActivity"\n            android:exported="true"\n            android:targetActivity=".MainActivity"\n            android:permission="android.permission.START_VIEW_PERMISSION_USAGE">\n            <intent-filter>\n                <action android:name="android.intent.action.VIEW_PERMISSION_USAGE" />\n                <category android:name="android.intent.category.HEALTH_PERMISSIONS" />\n            </intent-filter>\n        </activity-alias>\n    </application>`);
  }
  await writeFile(manifestPath, manifest);

  const valuesDir = 'android/app/src/main/res/values';
  await mkdir(valuesDir, { recursive: true });
  const stringsPath = `${valuesDir}/strings.xml`;
  let strings = '';
  try { strings = await readFile(stringsPath, 'utf8'); } catch { strings = '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n</resources>\n'; }
  const escapedUrl = privacyUrl.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const item = `<string name="rivl_privacy_policy_url">${escapedUrl}</string>`;
  if (strings.includes('name="rivl_privacy_policy_url"')) strings = strings.replace(/<string name="rivl_privacy_policy_url">[\s\S]*?<\/string>/, item);
  else strings = strings.replace('</resources>', `    ${item}\n</resources>`);
  await writeFile(stringsPath, strings);
}

async function configureIos() {
  const plistPath = 'ios/App/App/Info.plist';
  if (!await exists(plistPath)) return;
  let plist = await readFile(plistPath, 'utf8');
  const entries = [
    ['NSHealthShareUsageDescription', 'RIVL reads your workouts only after you grant Apple Health permission, so those activities can appear in your RIVL log.'],
    ['NSHealthUpdateUsageDescription', 'RIVL does not write health data to Apple Health. This message is required by the health integration package.']
  ];
  for (const [key, value] of entries) {
    if (!plist.includes(`<key>${key}</key>`)) plist = plist.replace('</dict>', `  <key>${key}</key>\n  <string>${value}</string>\n</dict>`);
  }
  await writeFile(plistPath, plist);
  await writeFile('ios/App/App/App.entitlements', `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>com.apple.developer.healthkit</key><true/><key>com.apple.developer.healthkit.access</key><array/></dict></plist>\n`);

  const projectPath = 'ios/App/App.xcodeproj/project.pbxproj';
  if (await exists(projectPath)) {
    let project = await readFile(projectPath, 'utf8');
    if (!project.includes('CODE_SIGN_ENTITLEMENTS')) project = project.replace(/(PRODUCT_BUNDLE_IDENTIFIER\s*=\s*[^;]+;)/g, '$1\n\t\t\t\tCODE_SIGN_ENTITLEMENTS = App/App.entitlements;');
    await writeFile(projectPath, project);
  }
}

await configureAndroid();
await configureIos();
if (!privacyUrl) console.warn('RIVL_PRIVACY_URL is not set. Health Connect permission requests require a real, publicly reachable HTTPS privacy policy before release.');
