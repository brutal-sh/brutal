import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'

import { prepareRoomsPolicy } from '#release/rooms/prepare-policy'
import * as v from 'valibot'

const currentScript = 'document.title = "Current"'
const nextScript = 'document.title = "Next"'
const currentIndex = `<script>${currentScript}</script>`
const nextIndex = `<script>${nextScript}</script>`
const issuer = 'https://rooms-issuer.example.test'
const endpoint = `${issuer}/ice`
const parseConfiguration = v.parser(v.pipe(v.string(), v.parseJson()))

function scriptHash(code: string): string {
  return `'sha256-${createHash('sha256').update(code).digest('base64')}'`
}

function configuration(policy: string): string {
  return (
    JSON.stringify(
      {
        cleanUrls: true,
        headers: [
          {
            source: '/elsewhere',
            headers: [{ key: 'Content-Security-Policy', value: "default-src 'self'" }]
          },
          {
            source: '/rooms/(.*)',
            headers: [
              { key: 'Cache-Control', value: 'private, no-store' },
              { key: 'Content-Security-Policy', value: policy }
            ]
          }
        ],
        rewrites: [{ source: '/rooms/:id/', destination: '/rooms/' }]
      },
      null,
      2
    ) + '\n'
  )
}

const currentHash = scriptHash(currentScript)
const nextHash = scriptHash(nextScript)
const otherHash = scriptHash('document.title = "Other"')

describe('staged Rooms policy', () => {
  test('updates the boot script and issuer in the Rooms rule while preserving the site configuration', () => {
    const current = configuration(
      `script-src 'self' ${otherHash} ${currentHash}; connect-src 'self' wss://broker.example.test; object-src 'none'`
    )
    const expected = configuration(
      `script-src 'self' ${otherHash} ${nextHash}; connect-src 'self' wss://broker.example.test ${issuer}; object-src 'none'`
    )
    const staged = prepareRoomsPolicy(current, currentIndex, nextIndex, endpoint)
    expect(parseConfiguration(staged)).toEqual(parseConfiguration(expected))
    expect(prepareRoomsPolicy(staged, currentIndex, nextIndex, endpoint)).toBe(staged)
  })

  test('updates the element directive when it controls the generated script', () => {
    const current = configuration(
      `script-src 'self' ${otherHash}; script-src-elem 'self' ${currentHash}; connect-src 'self'`
    )
    const expected = configuration(
      `script-src 'self' ${otherHash}; script-src-elem 'self' ${nextHash}; connect-src 'self' ${issuer}`
    )
    expect(
      parseConfiguration(prepareRoomsPolicy(current, currentIndex, nextIndex, endpoint))
    ).toEqual(parseConfiguration(expected))
  })

  test('rejects a policy whose boot script does not match either build', () => {
    const stale = configuration(`script-src 'self' ${otherHash}; connect-src 'self'`)
    expect(() => prepareRoomsPolicy(stale, currentIndex, nextIndex, endpoint)).toThrow(
      'missing the boot script hash'
    )
  })

  test.each(['http://rooms-issuer.example.test/ice', 'https://*.example.test/ice'])(
    'rejects an issuer that cannot be added as a specific HTTPS origin (%s)',
    (invalidEndpoint) => {
      const current = configuration(`script-src 'self' ${currentHash}; connect-src 'self'`)
      expect(() => prepareRoomsPolicy(current, currentIndex, nextIndex, invalidEndpoint)).toThrow(
        'must use HTTPS on a named host'
      )
    }
  )
})
