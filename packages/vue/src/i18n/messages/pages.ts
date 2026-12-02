import { params } from '@nanostores/i18n'

import { i18n } from '#vue/i18n/create'

export const pageMessageDefaults = {
  newPage: 'New page',
  rename: 'Rename',
  copyPageId: 'Copy page ID',
  pageId: 'page ID',
  movePageUp: 'Move page up',
  movePageDown: 'Move page down',
  duplicatePage: 'Duplicate page',
  duplicatePages: params('Duplicate {count} pages'),
  duplicatePageFailed: 'Could not duplicate the page.',
  delete: 'Delete',
  deletePages: params('Delete {count} pages'),
  deletePageFailed: 'Could not delete the page.',
  pageName: params('Page {number}'),
  pages: 'Pages',
  goToPage: 'Go to page…',
  recentPage: 'Recent',
  currentPage: 'Current page',
  pageNameLabel: 'Page name'
} as const

export const pageMessages = i18n('pages', pageMessageDefaults)
