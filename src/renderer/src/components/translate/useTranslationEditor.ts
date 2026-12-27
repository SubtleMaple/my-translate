import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { toast } from 'sonner'
import { useShallow } from 'zustand/react/shallow'
import { useTranslateStore } from '@/stores/translateStore'

/** 全文粘贴、右键替换和极简视图共用同一输入版本。切走页面也会废弃尚未完成的粘贴。 */
export function useTranslationEditor() {
  const state = useTranslateStore(useShallow(({ input, revision, setInput, status, output, outputWarning, error,
    translate, stop, clear, showExample }) => ({
    input, revision, setInput, status, output, outputWarning, error, translate, stop, clear, showExample
  })))
  const { input, revision, setInput, status, output, translate, stop, clear } = state
  const mobile = window.api.platform === 'android'
  const busy = status === 'loading' || status === 'streaming'
  const [showOutput, setShowOutput] = useState(!!output || busy)
  const [pasting, setPasting] = useState(false)
  const pastePending = useRef(false)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const readOnly = showOutput && (busy || Boolean(output))

  useEffect(() => {
    if (status === 'idle' || status === 'example') setShowOutput(status === 'example')
  }, [revision, status])

  function run() {
    if (busy) return
    setShowOutput(true)
    void translate()
  }

  async function paste(quick: boolean, replaceOutput = false) {
    if (pastePending.current || !textarea.current) return
    const field = textarea.current
    const start = field.selectionStart
    const end = field.selectionEnd
    pastePending.current = true
    setPasting(true)
    try {
      const text = await navigator.clipboard.readText()
      if (textarea.current !== field) return
      if (!text.trim()) { toast.info('剪贴板中没有文本'); return }
      if (revision !== useTranslateStore.getState().revision) { toast.info('原文已变化，请重新粘贴'); return }
      const replace = quick || replaceOutput
      setInput(replace ? text : input.slice(0, start) + text + input.slice(end))
      setShowOutput(quick)
      if (quick) void translate()
      else requestAnimationFrame(() => {
        if (textarea.current !== field) return
        field.focus()
        const caret = replace ? text.length : start + text.length
        field.setSelectionRange(caret, caret)
      })
    } catch { toast.error(mobile ? '无法读取剪贴板，请长按输入框粘贴' : '无法读取剪贴板，请在原文中按 Ctrl+V 粘贴') }
    finally { setPasting(false); pastePending.current = false }
  }

  async function copy() {
    try { await navigator.clipboard.writeText(output); toast.success('译文已复制') }
    catch { toast.error('复制失败，请选中译文手动复制') }
  }

  function keyboard(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing || !(event.ctrlKey || event.metaKey)) return
    if (event.key === 'Enter') { event.preventDefault(); run() }
    if (event.shiftKey && event.key.toLowerCase() === 'v') { event.preventDefault(); void paste(true) }
  }

  function contextMenu(event: MouseEvent<HTMLTextAreaElement>) {
    if (mobile) return
    event.preventDefault()
    void paste(false, event.currentTarget.readOnly)
  }

  function reset() {
    clear()
    setShowOutput(false)
    textarea.current?.focus()
  }

  return { ...state, mobile, busy, textarea, readOnly, pasting, copy, keyboard, contextMenu, reset,
    toggle: () => setShowOutput(value => !value), pasteAndRun: () => void paste(true), action: busy ? stop : run }
}

export type TranslationEditor = ReturnType<typeof useTranslationEditor>
