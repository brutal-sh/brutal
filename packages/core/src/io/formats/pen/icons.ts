import { groupBy } from 'es-toolkit'

import type { PenIconRequest, PenIconSource } from '@open-pencil/pen'

import { drawIcon, parseIconName, type IconData, type IconProvider } from '#core/icons'
import { buildIconData } from '#core/icons/svg'

const PEN_ICON_SIZE = 24
const optionsKey = (options: Record<string, number> | undefined) => JSON.stringify(options ?? null)
const requestKey = ({ name, options }: PenIconRequest) => `${name}\0${optionsKey(options)}`

async function bundledLucide(requests: readonly PenIconRequest[]): Promise<Map<string, IconData>> {
  const names = requests.map(({ name }) => parseIconName(name))
  const found = new Map<string, IconData>()
  if (!names.some((name) => name?.prefix === 'lucide')) return found
  const { icons: collection } = await import('@iconify-json/lucide')
  for (const name of names) {
    if (name?.prefix !== 'lucide') continue
    const resolved = collection.aliases?.[name.iconName]?.parent ?? name.iconName
    const icon = Object.hasOwn(collection.icons, resolved) ? collection.icons[resolved] : undefined
    if (!icon) continue
    found.set(
      `lucide:${name.iconName}`,
      buildIconData(
        icon,
        'lucide',
        name.iconName,
        collection.width ?? 24,
        collection.height ?? 24,
        PEN_ICON_SIZE
      )
    )
  }
  return found
}

/** Preload source requests, then collect exact variants resolved by the reader's overrides. */
export async function loadPenIcons(requests: readonly PenIconRequest[], provider: IconProvider) {
  const glyphs = new Map<string, IconData>()
  const seen = new Set<string>()
  const missing = new Map<string, PenIconRequest>()

  async function load(requests: readonly PenIconRequest[]) {
    for (const request of requests) seen.add(requestKey(request))
    const groups = groupBy(requests, (request) => optionsKey(request.options))
    await Promise.all(
      Object.values(groups).map(async (group) => {
        const local = await bundledLucide(group)
        const remaining = group.map(({ name }) => name).filter((name) => !local.has(name))
        const found =
          remaining.length > 0
            ? await provider
                .icons(remaining, PEN_ICON_SIZE, group[0]?.options)
                .catch(() => new Map<string, IconData>())
            : new Map<string, IconData>()
        for (const [name, icon] of [...local, ...found])
          glyphs.set(requestKey({ name, options: group[0]?.options }), icon)
      })
    )
  }

  const source: PenIconSource = {
    draw(graph, frameId, name, size, color, options) {
      const request = { name, options }
      const key = requestKey(request)
      const icon = glyphs.get(key)
      if (!icon) {
        if (!seen.has(key)) missing.set(key, request)
        return false
      }
      drawIcon(graph, frameId, icon, size, color)
      return true
    }
  }
  await load(requests)
  return {
    source,
    async loadMissing() {
      if (!missing.size) return false
      const requests = [...missing.values()]
      missing.clear()
      await load(requests)
      return true
    }
  }
}
