// Compare our own APK against the current build and the Android toolchain's manifest dump.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { unzipSync } = require('fflate')

const [apk, aapt, target] = process.argv.slice(2)
if (!apk || !aapt || !['preview', 'main'].includes(target)) throw Error('Expected APK, aapt2 and preview/main')
const root = path.resolve(__dirname, '..')
const version = require('../package.json').version
const source = fs.readFileSync(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8')
const field = name => source.match(new RegExp('android:' + name + '="([^"]+)"'))[1]
const pkg = 'com.mytranslate.mobile' + (target === 'preview' ? '.preview' : '')
const dump = (...args) => execFileSync(aapt, ['dump', ...args, apk], { encoding: 'utf8', windowsHide: true })
const badging = dump('badging')
const manifest = dump('xmltree', '--file', 'AndroidManifest.xml')
assert.ok(badging.includes("name='" + pkg + "' versionCode='" + field('versionCode') + "' versionName='" + version + "'"))
assert.ok(badging.includes("minSdkVersion:'" + field('minSdkVersion') + "'"))
assert.ok(badging.includes("targetSdkVersion:'" + field('targetSdkVersion') + "'"))
assert.ok(badging.includes("launchable-activity: name='com.mytranslate.mobile.MainActivity'"))
assert.deepEqual(Array.from(badging.matchAll(/uses-permission: name='([^']+)'/g), m => m[1]), ['android.permission.INTERNET'])
assert.match(manifest, /android:usesCleartextTraffic\([^)]*\)=false/)
assert.match(manifest, /android:allowBackup\([^)]*\)=false/)
assert.doesNotMatch(manifest, /android:debuggable\([^)]*\)=true|E: instrumentation/)
const entries = unzipSync(fs.readFileSync(apk))
const names = Object.keys(entries)
const files = names.filter(name => name.startsWith('assets/') && !name.endsWith('/'))
const asset = file => {
  const name = 'assets/' + file
  assert.ok(entries[name], 'missing ' + name)
  return Buffer.from(entries[name])
}
assert.deepEqual(files.filter(f => f.startsWith('assets/service/')).sort(),
  ['index.html', 'legacy.html', 'legacy.js', 'service.js', 'sql-wasm.wasm'].map(f => 'assets/service/' + f))
for (const name of files) {
  assert.match(name, /^assets\/(?:ui\/(?:android\/index\.html|THIRD-PARTY\.txt|assets\/[a-zA-Z0-9._-]+\.(?:css|js))|service\/[a-zA-Z0-9.-]+)$/)
  const local = fs.readFileSync(path.join(root, 'android/app/src/main', name))
  assert.ok(local.equals(entries[name]), 'asset mismatch ' + name)
}
for (const file of fs.readdirSync(path.join(root, 'android/app/src/main/assets/ui/assets'))) asset('ui/assets/' + file)
assert.ok(asset('service/sql-wasm.wasm').equals(fs.readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm'))))
const html = asset('ui/android/index.html').toString()
assert.match(asset('ui/THIRD-PARTY.txt').toString(), /react [0-9]/)
for (const policy of ["connect-src 'none'", "script-src 'self'", "worker-src 'self'", "frame-src 'none'", "object-src 'none'"]) {
  assert.ok(html.includes(policy), 'missing renderer CSP ' + policy)
}
assert.ok(asset('service/index.html').toString().includes("script-src 'self' 'wasm-unsafe-eval'"))
assert.ok(asset('service/legacy.html').toString().includes('src="legacy.js"'))
assert.doesNotMatch(names.join('\n'), /\.(?:p12|jks|pem|keystore|map)$|(?:mockmodel|smoketest)/im)
const dex = names.filter(name => /^classes\d*\.dex$/.test(name))
assert.ok(dex.length > 0)
for (const file of dex) {
  const code = Buffer.from(entries[file]).toString('latin1')
  assert.doesNotMatch(code, /MockModel|SmokeTest|test-only-password|model\.p12|setWebContentsDebuggingEnabled/)
}
console.log('Verified ' + pkg + ' ' + version + ', ' + files.length + ' packaged assets, manifest and DEX checks')
