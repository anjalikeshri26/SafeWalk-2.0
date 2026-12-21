// Usage (from the android-app folder):  node scripts/setup.js [server-url]
// 1) writes the server URL into capacitor.config.json  2) runs `npx cap add android` if needed  3) copies the native code
// 4) patches AndroidManifest.xml / build.gradle / variables.gradle  5) runs `npx cap sync android`.  Safe to run again.
const fs = require('fs'), path = require('path'), cp = require('child_process');
const root = path.resolve(__dirname, '..'), run = c => cp.execSync(c, { cwd: root, stdio: 'inherit', shell: true });
const url = process.argv[2];
if (url) { const f = path.join(root, 'capacitor.config.json'), j = JSON.parse(fs.readFileSync(f, 'utf8')); j.server.url = url; j.server.cleartext = url.startsWith('http://'); fs.writeFileSync(f, JSON.stringify(j, null, 2)); console.log('Server URL set to', url); }
if (!fs.existsSync(path.join(root, 'android'))) run('npx cap add android');
const app = path.join(root, 'android', 'app'), javaDir = path.join(app, 'src', 'main', 'java', 'com', 'safewalk', 'app'); fs.mkdirSync(javaDir, { recursive: true });
for (const dir of ['native/java/com/safewalk/app', 'native/android']) for (const f of fs.readdirSync(path.join(root, dir))) if (f.endsWith('.java')) fs.copyFileSync(path.join(root, dir, f), path.join(javaDir, f));
// Capacitor's template MainActivity lives in the app id's package; remove any other copy so only ours exists
const old = path.join(app, 'src', 'main', 'java', 'com', 'safewalk', 'app', 'MainActivity.kt'); if (fs.existsSync(old)) fs.unlinkSync(old);

const mf = path.join(app, 'src', 'main', 'AndroidManifest.xml'); let m = fs.readFileSync(mf, 'utf8');
const perms = ['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_LOCATION', 'FOREGROUND_SERVICE_MICROPHONE', 'POST_NOTIFICATIONS', 'RECORD_AUDIO', 'SEND_SMS', 'VIBRATE', 'WAKE_LOCK', 'ACCESS_NETWORK_STATE', 'INTERNET']
  .filter(p => !m.includes('android.permission.' + p)).map(p => `    <uses-permission android:name="android.permission.${p}" />`).join('\n');
if (perms) m = m.replace('<application', perms + '\n\n    <application');
if (!m.includes('JourneyService')) m = m.replace('</application>', `    <service android:name=".JourneyService" android:exported="false" android:foregroundServiceType="location|microphone" />
        <receiver android:name=".ActionReceiver" android:exported="false" />
        <receiver android:name=".SmsStatusReceiver" android:exported="false" />
    </application>`);
if (!m.includes('usesCleartextTraffic')) m = m.replace('<application', '<application android:usesCleartextTraffic="true"');   // development over http only: remove for an https server
fs.writeFileSync(mf, m);

const gf = path.join(app, 'build.gradle'); let g = fs.readFileSync(gf, 'utf8');
for (const dep of ["implementation 'com.google.android.gms:play-services-location:21.3.0'", "implementation 'androidx.work:work-runtime:2.9.1'"]) if (!g.includes(dep)) g = g.replace(/dependencies\s*\{/, m2 => m2 + '\n    ' + dep);
fs.writeFileSync(gf, g);
const vf = path.join(root, 'android', 'variables.gradle'); if (fs.existsSync(vf)) fs.writeFileSync(vf, fs.readFileSync(vf, 'utf8').replace(/minSdkVersion\s*=\s*\d+/, 'minSdkVersion = 26'));
run('npx cap sync android'); console.log('\nDone. Next: npx cap open android  (Android Studio) -> Run on your phone.');
