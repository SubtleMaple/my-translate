/** Electron 在远程错误前添加通道名，Android 直接返回业务消息。 */
export function errorMessage(error: unknown, fallback = '操作未完成，请重试'): string {
  if (!(error instanceof Error)) return fallback
  return error.message.replace(/^Error invoking remote method '[^']+': (?:(?:LlmError|Error): )?/, '') || fallback
}
