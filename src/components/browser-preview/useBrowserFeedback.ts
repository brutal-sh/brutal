import { watch, type Ref } from 'vue'

import { toast } from '@/app/shell/ui'

interface FeedbackOptions {
  error: () => string
  notice: Ref<string>
  captureRequiresMacOS: () => boolean
}

export function useBrowserFeedback(options: FeedbackOptions) {
  watch(
    options.error,
    (message) => {
      if (message) toast.error(message)
    },
    { immediate: true }
  )
  watch(options.notice, (message) => {
    if (message) toast.info(message)
  })
  watch(options.captureRequiresMacOS, (required) => {
    if (required) toast.info('Capture requires macOS.')
  })
}
