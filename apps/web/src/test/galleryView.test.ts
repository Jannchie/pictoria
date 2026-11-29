// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { router } from '@/router'
import { isGalleryRoute, routeFolder, routePostId } from '@/shared/galleryView'
import { postFolder } from '@/shared/postPaths'
import { ROOT_FOLDER } from '@/utils/folderTree'

// `meta.gallery` used to be declared next to `meta.view` on every gallery
// route; it is derived now, so the two can't disagree.
describe('isgalleryroute', () => {
  it('is true exactly on the waterfall routes', () => {
    const gallery = router.getRoutes().filter(isGalleryRoute).map(r => r.path).sort()
    expect(gallery).toEqual(['/', '/all', '/dir/:folder*', '/random', '/recently', '/unrated-artists'])
  })

  it('resolves concrete urls', () => {
    expect(isGalleryRoute(router.resolve('/dir/a/b'))).toBe(true)
    expect(isGalleryRoute(router.resolve('/post/1'))).toBe(false)
    expect(isGalleryRoute(router.resolve('/annotate'))).toBe(false)
  })
})

function folderOf(url: string) {
  return routeFolder(router.resolve(url).params)
}

function idOf(url: string) {
  return routePostId(router.resolve(url).params)
}

describe('routefolder', () => {
  it('joins the path segments of a folder route', () => {
    expect(folderOf('/dir/a')).toBe('a')
    expect(folderOf('/dir/a/b')).toBe('a/b')
    // An encoded slash decodes into one segment; it still reads as the path.
    expect(folderOf('/dir/a%2Fb')).toBe('a/b')
    // '@' only names the root as a whole segment.
    expect(folderOf('/dir/@a/b@')).toBe('@a/b@')
  })

  it('reads every spelling of the library root as root_folder', () => {
    for (const url of ['/dir', '/dir/', '/dir/@', '/dir/a/@', '/dir/@/a', '/all', '/random', '/post/3']) {
      expect(folderOf(url), url).toBe(ROOT_FOLDER)
    }
  })

  it('takes a bare string param too, and round-trips postfolder', () => {
    expect(routeFolder({ folder: 'a/b' })).toBe('a/b')
    expect(routeFolder({ folder: '@' })).toBe(ROOT_FOLDER)
    expect(routeFolder({ folder: '' })).toBe(ROOT_FOLDER)
    expect(routeFolder({ folder: [] })).toBe(ROOT_FOLDER)
    expect(folderOf(`/dir/${postFolder({ filePath: '' })}`)).toBe(ROOT_FOLDER)
    expect(folderOf(`/dir/${postFolder({ filePath: 'x/y' })}`)).toBe('x/y')
  })
})

describe('routepostid', () => {
  it('reads a decimal id', () => {
    expect(idOf('/post/12')).toBe(12)
    expect(idOf('/post/007')).toBe(7)
  })

  it('rejects anything that is not a whole positive id', () => {
    for (const url of ['/post/12abc', '/post/1e3', '/post/-1', '/post/0', '/post/1.5', '/post/%20', '/post/99999999999999999999', '/all']) {
      expect(idOf(url), url).toBeUndefined()
    }
    expect(routePostId({ postId: ['1'] })).toBeUndefined()
  })
})
