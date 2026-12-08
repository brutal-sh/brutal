import { expect, test } from 'bun:test'

import type { BrowserSelection } from '@/app/browser-preview/picker/schema'
import {
  browserSelectionCSS,
  browserSelectionSpacing,
  browserSelectionStyles
} from '@/app/browser-preview/picker/styles'

const pick: BrowserSelection = {
  tag: 'p',
  id: 'first',
  classes: 'message',
  box: { x: 12.5, y: 20, width: 200, height: 50 },
  path: [
    { tag: 'body', id: '' },
    { tag: 'p', id: 'first' }
  ],
  styles: {
    display: 'block',
    'background-color': 'rgba(0, 0, 0, 0)',
    'font-family': 'Inter',
    color: 'rgb(255, 255, 255)',
    'font-size': '16px',
    'font-weight': '400',
    'line-height': '25.6px',
    opacity: '1',
    'box-shadow': 'none'
  }
}

test('selected paragraph projects dimensions, position and type without empty paint groups', () => {
  const groups = browserSelectionStyles(pick)
  expect(groups.map((group) => group.id)).toEqual(['layout', 'position', 'typography'])
  expect(groups[0]?.values.map((value) => value.text)).toEqual(['200px', '50px'])
  expect(groups[1]?.values[0]?.text).toBe('13px')
  expect(groups[2]?.values.find((value) => value.label === 'Color')?.display).toBe('#ffffff')
  expect(browserSelectionCSS(pick)).toContain('line-height: 25.6px;')
  expect(browserSelectionCSS(pick)).toContain('width: 200px;')
})

test('each reported edge has a copy value, including uniform, zero, fractional and negative spacing', () => {
  const [padding, margin] = browserSelectionSpacing({
    'padding-top': '0px',
    'padding-right': '0px',
    'padding-bottom': '0px',
    'padding-left': '0px',
    'margin-top': '0px',
    'margin-right': '12.125px',
    'margin-bottom': '-4.5px',
    'margin-left': '0px'
  })
  expect(padding?.values.map((value) => [value.label, value.text])).toEqual([
    ['padding top', '0px'],
    ['padding right', '0px'],
    ['padding bottom', '0px'],
    ['padding left', '0px']
  ])
  expect(padding?.shorthand).toBe('0px')
  expect(margin?.values.map((value) => value.text)).toEqual(['0px', '12.125px', '-4.5px', '0px'])
  expect(margin?.shorthand).toBe('0px 12.125px -4.5px 0px')
  expect(browserSelectionSpacing({ 'margin-left': '16px' })[0]).toEqual({
    label: 'Margin',
    shorthand: '',
    values: [{ label: 'margin left', side: 'left', display: '16px', text: '16px' }]
  })
})

test('opaque fill, opacity and shadows preserve the copied CSS values', () => {
  const selected = {
    ...pick,
    styles: {
      ...pick.styles,
      'background-color': 'rgb(61, 153, 255)',
      opacity: '0.5',
      'box-shadow': 'rgb(0, 0, 0) 0px 2px 4px 0px'
    }
  }
  const groups = browserSelectionStyles(selected)
  expect(groups.find((group) => group.id === 'fill')?.values[0]?.display).toBe('#3d99ff')
  expect(groups.find((group) => group.id === 'opacity')?.values[0]).toEqual({
    label: 'Opacity',
    display: '50%',
    text: '0.5'
  })
  expect(groups.find((group) => group.id === 'shadow')?.values[0]?.text).toBe(
    selected.styles['box-shadow']
  )
})
