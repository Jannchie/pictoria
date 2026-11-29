import { useRoute } from 'vue-router'
import { postFilter, randomSeed } from '@/shared'
import { isGalleryRoute, routeFolder } from '@/shared/galleryView'
import { ROOT_FOLDER } from '@/utils/folderTree'

export function useWatchRoute() {
  const route = useRoute()
  // Fresh shuffle seed on each *entry* to /random (path change only, not on
  // query/filter tweaks). Stable across the infinite query's pages so offset
  // pagination doesn't reshuffle mid-scroll.
  watch(() => route.path, (path, oldPath) => {
    if (path === '/random' && !oldPath?.startsWith('/post/')) {
      randomSeed.value = Math.floor(Math.random() * 2_147_483_646) + 1
    }
  }, { immediate: true })
  watch(route, () => {
    switch (route.name) {
      case 'dir': {
        // The filter spells the root '.' (no folder constraint).
        const folder = routeFolder(route.params)
        postFilter.value.folder = folder === ROOT_FOLDER ? '.' : folder
        break
      }
      case 'all': {
        postFilter.value.folder = undefined
        break
      }
      default: {
        // The other gallery views (`/`, /random, /recently, /unrated-artists) span the whole library.
        if (isGalleryRoute(route)) {
          postFilter.value.folder = undefined
        }
      }
    }
  }, { immediate: true })
}
