export function roomsIssuerURL(endpoint: string): URL {
  const url = new URL(endpoint)
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(url.hostname)
  ) {
    throw new Error('The Rooms credential endpoint must use HTTPS on a named host.')
  }
  return url
}
