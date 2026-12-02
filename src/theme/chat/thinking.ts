export default {
  slots: {
    meter: 'inline-flex h-3 w-[19px] shrink-0 items-end justify-center gap-px',
    bar: 'w-[3px] rounded-[1px] bg-current data-[filled=false]:bg-muted/30',
    symbol: 'size-3.5 self-center',
    trigger: 'flex shrink-0 items-center data-[state=open]:bg-hover data-[state=open]:text-surface',
    /** Narrow composers show only the meter, leaving the width to the model name. */
    label: 'hidden truncate @[16rem]:inline',
    option: 'ml-auto'
  }
} as const
