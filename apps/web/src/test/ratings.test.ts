import { expect, it } from 'vitest'
import backend from '../../../../packages/db/src/post-values.ts?raw'
import { MAX_POST_RATING, MAX_POST_SCORE } from '../shared/ratings'

// The web app does not depend on @pictoria/db; read the source and compare.
it('score / rating bounds match packages/db', () => {
  expect(/export const MAX_POST_SCORE = (\d+)/.exec(backend)?.[1]).toBe(String(MAX_POST_SCORE))
  const ratings = [.../\bPOST_RATING = \{([^}]*)\}/.exec(backend)![1]!.matchAll(/:\s*(\d+)/g)].map(m => Number(m[1]))
  expect(Math.max(...ratings)).toBe(MAX_POST_RATING)
})
