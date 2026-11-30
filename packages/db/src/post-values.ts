/**
 * `posts.score` 与 `posts.rating` 的取值范围 —— 路由的校验、tagger 的 rating 换算、
 * 快速打分的参照图都从这里读，不各写一遍数字。两列的 0 都表示"还没有"。
 */

/** 人工打分（grade）：0 = 未打分，1..`MAX_POST_SCORE`。 */
export const MAX_POST_SCORE = 5

/**
 * 内容分级：0 = 未评级，其余按 Danbooru 的四级。名字是 tagger / Danbooru 的说法，
 * 值是 `posts.rating` 里存的整数。
 */
export const POST_RATING = {
  general: 1,
  sensitive: 2,
  questionable: 3,
  explicit: 4,
} as const

export type PostRatingName = keyof typeof POST_RATING

export const MAX_POST_RATING: number = Math.max(...Object.values(POST_RATING))
