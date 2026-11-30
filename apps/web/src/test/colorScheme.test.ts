/**
 * index.html paints the stored scheme before the app boots; `shared/colorScheme.ts`
 * owns it afterwards. If the two read different keys or defaults, the first frame
 * shows the wrong scheme on every reload until boot flips it.
 */
import { expect, it } from 'vitest'
import firstPaint from '../../index.html?raw'
import owner from '../shared/colorScheme.ts?raw'

it('index.html 的首帧脚本与 colorscheme.ts 用同一个 key 和默认值', () => {
  const key = /storageKey: '([^']+)'/.exec(owner)?.[1]
  const fallback = /initialValue: '([^']+)'/.exec(owner)?.[1]
  expect(key).toBeTruthy()
  expect(firstPaint).toContain(`localStorage.getItem('${key}') || '${fallback}'`)
  expect(firstPaint).toContain('dataset.scheme')
})
