import { controlHeight } from '@/theme/control'

export default {
  slots: {
    root: 'min-w-0 rounded-xl border border-border bg-input transition-colors hover:border-muted/60 focus-within:border-panel-focus focus-within:ring-1 focus-within:ring-accent/30',
    attachment: 'm-2 mb-0',
    context: 'min-w-0 justify-self-start',
    control: 'min-w-0',
    toolbar: 'flex min-w-0 items-center gap-1 px-1.5 pb-1.5',
    model: 'min-w-0 flex-1',
    leading: '',
    actions: 'ml-auto flex shrink-0 items-center gap-1'
  },
  variants: {
    size: {
      xs: { toolbar: controlHeight.xs },
      sm: { toolbar: controlHeight.sm },
      md: { toolbar: controlHeight.md },
      lg: { toolbar: controlHeight.lg }
    },
    compact: {
      true: {
        root: 'group/input-group grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-1 rounded-[22px] border-island-border bg-panel [[data-theme=light]_&]:bg-[#fafafa] @min-[360px]/composer:data-[context=true]:grid-cols-[auto_auto_minmax(0,1fr)] @min-[480px]/composer:grid-cols-[auto_minmax(0,1fr)_min(36%,9rem)_auto] @min-[480px]/composer:data-[context=true]:grid-cols-[auto_auto_minmax(0,1fr)_min(36%,9rem)_auto] @min-[480px]/composer:pr-2.5',
        attachment: 'col-span-full max-h-28 overflow-y-auto',
        context: 'max-w-full pr-2 @min-[360px]/composer:max-w-[min(20cqw,8rem)]',
        control: '@max-[360px]/composer:group-data-[context=true]/input-group:col-span-full',
        toolbar: 'col-span-full px-1 pb-1 @min-[480px]/composer:contents',
        leading: 'flex items-center pl-1',
        model: 'max-w-52',
        actions: '@min-[480px]/composer:ml-0'
      }
    },
    disabled: {
      true: { root: 'opacity-60' }
    }
  },
  defaultVariants: {
    size: 'sm' as const,
    disabled: false
  }
}
