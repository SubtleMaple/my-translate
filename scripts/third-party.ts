import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Plugin } from 'vite'

/** 保留打入界面的库随包提供的说明和许可。主程序与文件解析 Worker 不在界面模块图中。 */
export function thirdPartyNotices(): Plugin {
  return {
    name: 'third-party-notices',
    apply: 'build',
    generateBundle() {
      const roots = new Set(['sql.js', 'ts-fsrs', 'norvig-frequencies', 'unpdf', 'fflate']
        .map(name => resolve('node_modules', name)))
      for (const id of this.getModuleIds()) {
        const root = id.replace(/\\/g, '/').replace(/^\0/, '').match(/^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)/)?.[1]
        if (root && existsSync(join(root, 'package.json'))) roots.add(resolve(root))
      }
      const packages = new Map<string, string>()
      for (const root of roots) {
        const meta = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
        const title = meta.name + ' ' + meta.version
        const files = readdirSync(root, { withFileTypes: true }).filter(f =>
          f.isFile() && /^(licen[cs]e|copying|notice)([-.].+)?$/i.test(f.name))
        const body = files.map(file => readFileSync(join(root, file.name), 'utf8').trim())
        const license = typeof meta.license === 'string' ? meta.license : meta.license?.type
        packages.set(title, [title, license, ...body].filter(Boolean).join('\n'))
      }
      const source = [...packages.keys()].sort().map(name => packages.get(name)).join('\n\n------------\n\n') + '\n'
      this.emitFile({ type: 'asset', fileName: 'THIRD-PARTY.txt', source })
    }
  }
}
