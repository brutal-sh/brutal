const IME_PROCESSED_KEY_CODE = 229

export function shouldSubmitBrowserAddress(event: KeyboardEvent): boolean {
  // WebKit can deliver the confirming keydown after compositionend.
  return !event.isComposing && event.keyCode !== IME_PROCESSED_KEY_CODE && !event.repeat
}
