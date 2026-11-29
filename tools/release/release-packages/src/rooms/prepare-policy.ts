import { createHash } from 'node:crypto'

import * as v from 'valibot'

const ROOMS_ROUTE = '/rooms/(.*)'
const CSP_HEADER = 'content-security-policy'

const siteConfigurationSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.looseObject({
    headers: v.array(
      v.looseObject({
        source: v.string(),
        headers: v.array(v.looseObject({ key: v.string(), value: v.string() }))
      })
    )
  })
)

function issuerOrigin(endpoint: string): string {
  const url = new URL(endpoint)
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(url.hostname)
  ) {
    throw new Error('The Rooms credential endpoint must use HTTPS on a named host.')
  }
  return url.origin
}

/** The generated Rooms index has one plain script from Vite's boot splash plugin. */
function bootScriptHash(html: string): string {
  // The HTML parser normalizes line endings before the browser checks the hash.
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)]
  const code = scripts[0]?.[1]
  if (scripts.length !== 1 || !code?.trim()) {
    throw new Error('The Rooms index must contain one generated boot script.')
  }
  const digest = createHash('sha256').update(code.replace(/\r\n?/g, '\n')).digest('base64')
  return `'sha256-${digest}'`
}

function updateSourceList(policy: string, name: string, source: string, replace?: string): string {
  const directives = policy.split(';')
  const matches = directives
    .map((directive, index) => ({ index, tokens: directive.trim().split(/\s+/) }))
    .filter(({ tokens }) => tokens[0]?.toLowerCase() === name)
  if (matches.length !== 1) throw new Error(`The Rooms policy must contain one ${name} directive.`)

  const { index, tokens } = matches[0]
  const currentSources = tokens.slice(1)
  if (replace && !currentSources.includes(replace) && !currentSources.includes(source)) {
    throw new Error(`The Rooms ${name} directive is missing the boot script hash.`)
  }

  const sources = currentSources.filter((token) => token !== replace)
  if (sources.includes("'none'")) {
    throw new Error(`The Rooms ${name} directive forbids every source.`)
  }
  if (!sources.includes(source)) sources.push(source)
  const indent = /^\s*/.exec(directives[index])?.[0] ?? ''
  directives[index] = `${indent}${tokens[0]} ${sources.join(' ')}`
  return directives.join(';')
}

export function prepareRoomsPolicy(
  siteConfiguration: string,
  oldRoomsIndex: string,
  newRoomsIndex: string,
  endpoint: string
): string {
  const config = v.parse(siteConfigurationSchema, siteConfiguration)
  const rules = config.headers.filter(({ source }) => source === ROOMS_ROUTE)
  if (rules.length !== 1) throw new Error('Expected one Rooms header rule in vercel.json.')
  const entries = rules[0].headers.filter(({ key }) => key.toLowerCase() === CSP_HEADER)
  if (entries.length !== 1) throw new Error('Expected one Content Security Policy for Rooms.')

  const header = entries[0]
  const scriptDirective = /(?:^|;)\s*script-src-elem(?:\s|;|$)/i.test(header.value)
    ? 'script-src-elem'
    : 'script-src'
  const scriptPolicy = updateSourceList(
    header.value,
    scriptDirective,
    bootScriptHash(newRoomsIndex),
    bootScriptHash(oldRoomsIndex)
  )
  header.value = updateSourceList(scriptPolicy, 'connect-src', issuerOrigin(endpoint))
  return JSON.stringify(config, null, 2) + '\n'
}

if (import.meta.main) {
  const [siteConfig, oldIndex, newIndex, output] = Bun.argv.slice(2)
  const endpoint = process.env.VITE_BRUTAL_TURN_CREDENTIALS_URL
  if (!siteConfig || !oldIndex || !newIndex || !output || !endpoint) {
    throw new Error(
      'Set VITE_BRUTAL_TURN_CREDENTIALS_URL and pass vercel.json, the current and new Rooms indexes, and the output path.'
    )
  }
  const [config, previous, next] = await Promise.all(
    [siteConfig, oldIndex, newIndex].map((path) => Bun.file(path).text())
  )
  await Bun.write(output, prepareRoomsPolicy(config, previous, next, endpoint))
}
