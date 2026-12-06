import { APP_RELEASE_VERSION } from '@/app/runtime/version'

export const BRUTAL_SUPPORT_URL = 'https://github.com/brutal-sh/brutal-feedback'
export const BRUTAL_RELEASES_URL = 'https://github.com/brutal-sh/brutal/releases'
const LEGACY_RELEASES_URL = `${BRUTAL_SUPPORT_URL}/releases`
const LAST_FEEDBACK_BETA = 26

export function brutalReleaseNotesURL(version: string): string {
  const feedbackBeta = /^0\.16\.0-beta\.(\d+)$/.exec(version)?.[1]
  const releases =
    feedbackBeta !== undefined && Number(feedbackBeta) <= LAST_FEEDBACK_BETA
      ? LEGACY_RELEASES_URL
      : BRUTAL_RELEASES_URL
  return `${releases}/tag/v${encodeURIComponent(version)}`
}

export function brutalBugReportURL(title?: string): string {
  const url = new URL(`${BRUTAL_SUPPORT_URL}/issues/new`)
  url.searchParams.set('template', 'bug.yml')
  if (title) url.searchParams.set('title', title)
  url.searchParams.set('version', APP_RELEASE_VERSION)
  return url.href
}
