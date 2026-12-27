import { normalizeLlmShape } from './llm'
import { DEFAULT_SETTINGS, type AppSettings, type DeepPartial, type LlmProviderConfig } from './types'

type Guard = (value: unknown) => boolean
type Rules<T> = { [K in keyof T]-?: T[K] extends object ? Rules<T[K]> : Guard }
interface RuleTree { [field: string]: Guard | RuleTree }

const has = (obj: object, key: string) => Object.prototype.hasOwnProperty.call(obj, key)
function record(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

const flag: Guard = value => typeof value === 'boolean'
const oneOf = (...values: string[]): Guard => value => typeof value === 'string' && values.includes(value)
const field = (max: number): Guard => value =>
  typeof value === 'string' && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value)
const bounds: Guard = value => {
  if (value === null) return true
  if (!record(value) || Object.keys(value).length !== 4) return false
  return ['x', 'y', 'width', 'height'].every(key => {
    const n = value[key]
    return has(value, key) && typeof n === 'number' && Number.isSafeInteger(n) &&
      (key === 'x' || key === 'y' ? Math.abs(n) <= 1_000_000 : n > 0 && n <= 65_536)
  })
}

const provider: Rules<LlmProviderConfig> = {
  baseURL: field(4096),
  apiKey: field(16_384),
  model: field(1024),
  thinking: oneOf('auto', 'off')
}

// Keep the IPC and on-disk allowlists in lockstep with the shared contract.
const rules: Rules<AppSettings> = {
  llm: { type: oneOf('openai', 'anthropic'), openai: provider, anthropic: provider },
  window: { alwaysOnTop: flag, opacity: value => typeof value === 'number' && value >= 0.5 && value <= 1, bounds },
  ui: {
    theme: oneOf('system', 'light', 'dark'),
    minimal: flag,
    palette: oneOf('bamboo', 'indigo', 'iris', 'amber', 'cinnabar', 'graphite')
  },
  vocab: {
    sortBy: oneOf('time', 'alpha', 'count', 'unfamiliar', 'familiar', 'risk'),
    view: oneOf('list', 'cloud', 'groups'),
    cloudMetric: oneOf('weakness', 'count', 'familiarity')
  }
}

function parse(input: unknown, tree: RuleTree, strict: boolean): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  if (!record(input)) {
    if (strict) throw Error('设置格式无效')
    return result
  }
  for (const [key, value] of Object.entries(input)) {
    if (!has(tree, key)) {
      if (strict) throw Error('不支持的设置项')
      continue
    }
    if (value === undefined) continue
    const rule = tree[key]
    if (typeof rule !== 'function') result[key] = parse(value, rule, strict)
    else if (rule(value)) result[key] = record(value) ? { ...value } : value
    else if (strict) throw Error('设置值无效，请检查输入')
  }
  return result
}

/** Reject the entire command if any field is invalid. Never echo a value in the error. */
export function parseSettingsPatch(input: unknown): DeepPartial<AppSettings> {
  return parse(input, rules, true)
}

/** Older preference files can omit fields and contain obsolete display options. */
export function mergeSettings(base: AppSettings, input: unknown): AppSettings {
  const patch: DeepPartial<AppSettings> = parse(input, rules, false)
  return {
    llm: {
      type: patch.llm?.type ?? base.llm.type,
      openai: { ...base.llm.openai, ...patch.llm?.openai },
      anthropic: { ...base.llm.anthropic, ...patch.llm?.anthropic }
    },
    window: { ...base.window, ...patch.window },
    ui: { ...base.ui, ...patch.ui },
    vocab: { ...base.vocab, ...patch.vocab }
  }
}

/** Do not silently discard a malformed secret or pair it with a fallback endpoint. */
export function readSettingsFile(raw: unknown): AppSettings {
  if (!record(raw)) throw Error('设置格式无效，原文件已保留')
  if (raw.llm !== undefined) {
    const llm = raw.llm
    if (!record(llm)) throw Error('模型设置无效，原文件已保留')
    for (const value of [llm, llm.openai, llm.anthropic]) {
      if (value === undefined) continue
      if (!record(value) ||
          (has(value, 'apiKey') && !provider.apiKey(value.apiKey)) ||
          (has(value, 'baseURL') && !provider.baseURL(value.baseURL))) {
        throw Error('模型地址或密钥无效，原文件已保留')
      }
    }
    if ((llm.openai || llm.anthropic) && llm.apiKey) throw Error('模型密钥配置存在冲突，原文件已保留')
  }
  return mergeSettings(DEFAULT_SETTINGS, normalizeLlmShape(raw))
}
