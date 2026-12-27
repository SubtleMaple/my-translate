import { Toaster as Sonner } from 'sonner'
import { useSettingsStore } from '@/stores/settingsStore'

type ToasterProps = React.ComponentProps<typeof Sonner>

/** 极简模式只占用工具栏下面的状态行，留出正文和输入光标。 */
function Toaster({ ...props }: ToasterProps) {
  const minimal = useSettingsStore((s) => s.settings.ui.minimal)
  const offset = minimal ? { top: window.api.platform === 'android' ? 89 : 73, right: 6 } : 72
  return (
    <Sonner
      position={minimal ? 'top-right' : 'bottom-center'}
      offset={offset}
      mobileOffset={offset}
      duration={2400}
      visibleToasts={1}
      className={minimal ? 'toaster group compact-toasts' : 'toaster group'}
      toastOptions={{
        // Informational notices must not intercept rapid add/copy/navigation clicks.
        style: { pointerEvents: 'none' },
        classNames: {
          toast:
            'group toast group-[.toaster]:bg-background group-[.toaster]:text-foreground group-[.toaster]:border-border group-[.toaster]:shadow-lg',
          description: 'group-[.toast]:text-muted-foreground'
        }
      }}
      {...props}
    />
  )
}

export { Toaster }
