import type { PenOverride } from './schema'

/** Runtime provenance for an authored font family. The symbol never enters .pen JSON. */
export const PEN_FONT_SCOPE = Symbol('penFontScope')
export type FontScopedPen<T extends PenOverride> = T & { [PEN_FONT_SCOPE]?: string }
