// Compare packaged runtime to the tested out/ build, plus icon/WASM resources.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const builder = require.resolve('app-builder-lib', { paths: [require.resolve('electron-builder')] })
const asar = require(require.resolve('@electron/asar', { paths: [builder] }))
const repo = path.resolve(__dirname, '..')
// Optional output directory supports release builds alongside a running unpacked app.
const output = path.resolve(repo, process.argv[2] || 'release')
const resources = path.join(output, 'win-unpacked/resources')
const archive = path.join(resources, 'app.asar')
const metadata = require('../package.json')
const packagedMetadata = JSON.parse(asar.extractFile(archive, 'package.json').toString())
assert.equal(packagedMetadata.version, metadata.version, 'packaged application version')
const preview = process.argv.includes('--preview')
const productName = preview ? 'My Translate Preview' : metadata.productName
assert.equal(packagedMetadata.name, preview ? 'my-translate-preview' : metadata.name, 'install directory')
assert.equal(packagedMetadata.productName, productName, 'Electron profile name')
assert.equal(packagedMetadata.main, metadata.main)
assert.deepEqual(packagedMetadata.dependencies, metadata.dependencies, 'main process dependencies')
const entries = asar.listPackage(archive).map(file => file.replaceAll('\\', '/').slice(1))
assert.ok(entries.every(file => /^(?:node_modules(?:\/|$)|out(?:\/|$)|package\.json$)/.test(file)), 'unexpected top-level file')
assert.doesNotMatch(entries.join('\n'), /\.(?:db|sqlite|p12|jks|pem|map|node)$|(?:^|\/)settings\.json$/im)
const modules = entries.filter(name => /^node_modules\/[^/]+$/.test(name)).map(name => name.split('/')[1])
assert.deepEqual(modules.sort(), Object.keys(metadata.dependencies).sort(), 'unexpected external module')
for (const name of modules) {
  const dir = path.join('node_modules', name)
  const pkg = JSON.parse(asar.extractFile(archive, path.join(dir, 'package.json')).toString())
  assert.equal(pkg.version, JSON.parse(fs.readFileSync(path.join(repo, dir, 'package.json'), 'utf8')).version, name)
  assert.ok(fs.readFileSync(require.resolve(name)).equals(asar.extractFile(archive, path.join(dir, pkg.main))), name)
}
const renderer = asar.extractFile(archive, path.join('out', 'renderer', 'index.html')).toString()
for (const policy of ["connect-src 'none'", "script-src 'self'", "worker-src 'self'", "object-src 'none'"]) {
  assert.ok(renderer.includes(policy), 'missing renderer CSP ' + policy)
}
assert.match(asar.extractFile(archive, path.join('out', 'renderer', 'THIRD-PARTY.txt')).toString(), /react [0-9]/)
assert.ok(fs.statSync(path.join(output, 'win-unpacked', productName + '.exe')).isFile(), 'application executable')
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)])
}
const files = walk(path.join(repo, 'out'))
for (const file of files) {
  const relative = path.relative(repo, file)
  assert.ok(fs.readFileSync(file).equals(asar.extractFile(archive, relative)), relative)
}
for (const name of ['icon.ico', 'tray.ico']) {
  assert.ok(fs.readFileSync(path.join(repo,'build',name)).equals(fs.readFileSync(path.join(resources,name))), name)
}
assert.ok(fs.readFileSync(path.join(repo,'node_modules/sql.js/dist/sql-wasm.wasm')).equals(fs.readFileSync(path.join(resources,'sql-wasm.wasm'))))
const fsrsPackage = JSON.parse(asar.extractFile(archive, path.join('node_modules', 'ts-fsrs', 'package.json')).toString())
assert.equal(fsrsPackage.version, require('../package.json').dependencies['ts-fsrs'])
const installer = path.join(output, productName + '-Setup-' + metadata.version + '.exe')
const sha256 = crypto.createHash('sha256').update(fs.readFileSync(installer)).digest('hex')
if (preview) {
  const helper = 'initialize-preview.ps1'
  const script = fs.readFileSync(path.join(__dirname, helper))
  const digest = crypto.createHash('sha256').update(script).digest('hex')
  const manifest = path.join(output, 'SHA256SUMS.txt')
  const expected = sha256 + '  ' + path.basename(installer) + '\n' + digest + '  ' + helper + '\n'
  if (process.argv.includes('--write-manifest')) {
    fs.writeFileSync(path.join(output, helper), script)
    fs.writeFileSync(manifest, expected, 'utf8')
  }
  assert.ok(fs.readFileSync(path.join(output, helper)).equals(script), 'preview migration helper differs from its source')
  assert.equal(fs.readFileSync(manifest, 'utf8'), expected, 'preview SHA256 mismatch')
}
console.log(JSON.stringify({ appVersion: packagedMetadata.version, runtimeFilesMatched: files.length, resourcesMatched: 3, fsrsVersion: fsrsPackage.version, installer, bytes: fs.statSync(installer).size, sha256 }, null, 2))
