// 直接双击打开的离线文件。JS、样式和 Worker 内嵌，不读取或改写应用构建目录。
const { createHash } = require('node:crypto')
const { readFile, writeFile, mkdir } = require('node:fs/promises')
const { resolve, dirname } = require('node:path')
const { build, transform } = require(require.resolve('esbuild', { paths: [require.resolve('vite')] }))
const postcss = require('postcss')
const tailwindcss = require('tailwindcss')
const autoprefixer = require('autoprefixer')
const theme = require('../tailwind.config.js')

const root = resolve(__dirname, '..')
const output = resolve(root, 'release/reading-workspace/tools/词库分卷.html')
const integrity = text => 'sha256-' + createHash('sha256').update(text).digest('base64')

async function bundle(entry, define = {}) {
  const result = await build({
    absWorkingDir: root, entryPoints: [entry], tsconfig: 'tsconfig.web.json',
    bundle: true, platform: 'browser', format: 'iife', target: 'es2020',
    write: false, minify: true, legalComments: 'inline', charset: 'utf8',
    define: { 'process.env.NODE_ENV': '"production"', ...define }
  })
  return result.outputFiles[0].text
}

async function styles() {
  const from = resolve(root, 'src/renderer/src/styles/globals.css')
  const source = await readFile(from, 'utf8')
  const content = ['src/transfer/App.tsx', 'src/renderer/src/components/ui/button.tsx']
    .map(file => resolve(root, file).replaceAll('\\', '/'))
  const result = await postcss([tailwindcss({ ...theme, content }), autoprefixer])
    .process(source + '\nbody {overflow:auto;color-scheme:light} .dark body {color-scheme:dark}', { from })
  return (await transform(result.css, { loader: 'css', minify: true, legalComments: 'inline' })).code
}

async function main() {
  const [worker, css] = await Promise.all([bundle('src/transfer/split.worker.ts'), styles()])
  const js = await bundle('src/transfer/App.tsx', { __SPLIT_WORKER__: JSON.stringify(worker) })
  if (/<\/script/i.test(js) || /<\/style/i.test(css)) throw Error('内嵌内容不能提前结束标签')
  const csp = [
    "default-src 'none'", "connect-src 'none'", "base-uri 'none'", "form-action 'none'",
    "object-src 'none'", "worker-src blob:", `script-src '${integrity(js)}'`, `style-src '${integrity(css)}'`
  ].join('; ')
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>词库分卷 · My Translate</title>
<style>${css}</style>
</head>
<body>
<div id="root"><p>请使用支持 JavaScript 的新版浏览器打开完整的离线分卷工具。</p></div>
<script>${js}</script>
</body>
</html>
`
  await mkdir(dirname(output), { recursive: true })
  await writeFile(output, html)
  console.log('已生成词库分卷工具', output, Buffer.byteLength(html), 'bytes')
}

main().catch(error => { console.error(error); process.exitCode = 1 })
