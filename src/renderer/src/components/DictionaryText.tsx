import { memo } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

// 详情可能来自旧库或服务商。保留文字与表格，禁止 HTML、外部资源和跳转。
export const DictionaryText = memo(function DictionaryText({ text }: { text: string }) {
  return <div className="dictionary-prose prose prose-sm min-w-0 max-w-none overflow-x-auto dark:prose-invert">
    <ReactMarkdown skipHtml remarkPlugins={[remarkGfm]} components={{
      a: ({ children }) => <span>{children}</span>,
      img: ({ alt }) => <span>{alt || ''}</span>,
      input: () => null,
      h1: ({ children }) => <h3>{children}</h3>,
      h2: ({ children }) => <h3>{children}</h3>
    }}>{text}</ReactMarkdown>
  </div>
})
