export default {
  slots: {
    root: '@container/browser flex min-h-0 min-w-0 flex-1 flex-col bg-panel text-panel-foreground',
    toolbar:
      'flex min-h-[43px] shrink-0 flex-wrap items-center gap-y-1 border-b border-menu-border px-2 py-1',
    navigation: 'flex shrink-0 items-center gap-0.5',
    address:
      'mx-2 flex h-7 min-w-0 flex-[1_1_9rem] items-center gap-1 rounded-[14px] bg-panel-foreground/5 px-1.5 hover:bg-panel-foreground/8 focus-within:ring-1 focus-within:ring-panel-foreground/20 @max-[220px]/browser:mx-0 @max-[220px]/browser:h-auto @max-[220px]/browser:flex-wrap @max-[220px]/browser:gap-y-0 dark:bg-panel-foreground/15 dark:hover:bg-panel-foreground/20 dark:focus-within:ring-panel-foreground/35',
    input:
      'h-7 min-w-0 flex-1 rounded-[14px] border-transparent bg-transparent px-0 text-xs font-medium text-panel-foreground shadow-none hover:border-transparent focus:border-transparent focus:ring-0 @max-[220px]/browser:min-w-14',
    addressIcon: 'size-5 shrink-0',
    addressActions:
      'flex h-5 shrink-0 items-center gap-1 @max-[220px]/browser:ml-auto @max-[220px]/browser:h-7',
    toolbarActions:
      'ml-auto flex min-w-0 max-w-full shrink-0 flex-wrap items-center justify-end gap-y-1 *:shrink-0',
    viewport:
      'h-5 w-7 rounded-full bg-panel-foreground/6 hover:bg-panel-foreground/10 dark:bg-panel-foreground/15 dark:hover:bg-panel-foreground/25',
    closePage: 'size-5',
    importButton:
      'ml-1.5 mr-2 h-7 w-auto shrink-0 rounded-md border-0 bg-browser-action px-3 text-sm font-medium text-on-browser-action hover:bg-browser-action/90 disabled:opacity-25 @max-[460px]/browser:w-7 @max-[460px]/browser:px-0',
    importGlyph: 'hidden size-3.5 @max-[460px]/browser:block',
    importLabel: 'inline @max-[460px]/browser:hidden',
    separator: 'mx-2.5 h-4 w-px shrink-0 bg-menu-border',
    codingButton: 'mr-1',
    moreButton: 'mr-1',
    popup: 'min-w-32 rounded-md border border-menu-border shadow-lg',
    popupItem:
      'cursor-default rounded-sm font-medium leading-4 text-browser-menu-foreground data-[highlighted]:bg-browser-menu-highlight data-[disabled]:text-browser-menu-foreground data-[disabled]:opacity-50',
    popupSeparator: '-mx-1 my-1 h-px bg-browser-menu-separator',
    feedback: 'mx-2 my-1 shrink-0 px-2 py-1',
    feedbackText: 'wrap-anywhere',
    surface: 'relative min-h-0 flex-1 overflow-hidden bg-panel',
    clipRegion: 'flex min-h-0 flex-1 flex-col overflow-hidden',
    deviceRim: 'pointer-events-none absolute ring-1 ring-island-border',
    heightHandle:
      'flex h-4 shrink-0 touch-none cursor-ns-resize items-center justify-center border-t border-menu-border text-muted outline-none hover:bg-panel-foreground/4 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent',
    clippedSpace:
      'min-h-0 flex-1 bg-canvas bg-[repeating-linear-gradient(-45deg,color-mix(in_srgb,var(--color-panel-foreground)_12%,transparent)_0_1px,transparent_1px_4px)]',
    pageBacking: 'pointer-events-none absolute bg-white',
    backdrop: 'pointer-events-none absolute max-w-none select-none',
    landing: 'absolute inset-0 overflow-auto border-x border-island-border bg-panel',
    content: 'mx-auto flex min-h-full w-full max-w-[720px] flex-col px-5 py-14',
    introduction: 'text-center',
    mark: 'mx-auto flex size-14 items-center justify-center rounded-2xl bg-panel-foreground text-panel',
    heading: 'mt-4 text-lg font-semibold',
    description: 'mx-auto mt-1 max-w-[440px] text-base leading-relaxed text-muted',
    enter: 'mt-6 h-8 gap-2 px-4',
    features: 'mt-12 grid grid-cols-1 gap-2 @[381px]/browser:grid-cols-3',
    feature:
      'flex items-start gap-3 p-2 text-left @[381px]/browser:flex-col @[381px]/browser:items-center @[381px]/browser:text-center',
    featureIcon:
      'flex size-9 shrink-0 items-center justify-center rounded-lg bg-panel-foreground/12',
    featureTitle: 'text-sm font-medium',
    featureDescription: 'mt-1 text-sm text-muted',
    suggestions: 'mt-6',
    historyHeading: 'mb-3 flex items-center justify-between gap-2',
    suggestionsHeading: 'flex items-center gap-2.5 text-sm font-medium',
    historyRows: 'flex flex-col gap-1.5',
    historyRow:
      'relative h-auto min-h-[42px] w-full justify-start gap-2 rounded-[10px] border border-panel-foreground/7 px-3 py-2.5 pr-[68px] text-sm font-medium leading-5 hover:border-panel-foreground/12 dark:border-panel-foreground/12 dark:hover:border-panel-foreground/20',
    historyArrow: 'absolute top-1/2 right-3 size-3.5 -translate-y-1/2 text-muted',
    historyRemove:
      'absolute top-1/2 right-[34px] size-[22px] -translate-y-1/2 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100',
    privacy: 'mx-auto mt-6 max-w-[390px] text-center text-[11px] text-muted/80'
  }
}
