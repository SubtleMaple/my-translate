import { Component, type ReactNode } from 'react'
import { AlertCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'

/** 一个视图出错时保留窗口按钮、导航和其他视图的编辑状态。 */
export class PageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    if (!this.state.failed) return this.props.children
    return <section role="alert" className="mx-auto flex max-w-xs flex-col items-center gap-3 px-3 py-5 text-center">
      <AlertCircle className="size-6 text-destructive" />
      <p className="text-sm">页面显示遇到问题，请重试或切换页面。</p>
      <Button size="sm" onClick={() => this.setState({ failed: false })}>重新加载页面</Button>
    </section>
  }
}
