export const STALE_TIMES = {
  DEFAULT: 1000 * 60 * 5,
  EVENTS: 1000 * 60 * 2,
  CITIES: 1000 * 60 * 30,
  TAGS: 1000 * 60 * 60,
} as const

export const NOTIFICATION_REFETCH_INTERVAL = 30000

export const PAGE_SIZES = {
  EVENTS: 12,
  VENUES: 24,
  ARTISTS: 24,
  FEED: 10,
  MOCK_DEFAULT: 10,
} as const

export const RATE_LIMITS = {
  ATTENDANCE: 2000,
  REVIEW_CREATE: 5000,
  LIST_CREATE: 5000,
  LIST_ITEM: 2000,
  SETLIST_CREATE: 5000,
  // setlist.fm's quota is shared by every user of the app (see setlist-import).
  SETLIST_IMPORT: 3000,
  PHOTO_UPLOAD: 3000,
  COMMENT_CREATE: 3000,
  REACTION: 1000,
  FOLLOW: 2000,
  PROFILE_UPDATE: 3000,
  NOTIFICATION_MARK_READ: 1000,
  PREFERENCE_UPDATE: 2000,
  SONG_CREATE: 3000,
  PUSH_TOGGLE: 3000,
} as const

export const QUERY_DEFAULTS = {
  RETRY: 2,
} as const

export const STORAGE = {
  REVIEW_PHOTOS_BUCKET: 'review-photos',
  AVATAR_BUCKET: 'avatar-photos',
  SIGNED_URL_EXPIRY: 3600,
} as const

export const FILE_LIMITS = {
  AVATAR_MAX_BYTES: 5 * 1024 * 1024,
  AVATAR_MAX_DIMENSION: 400,
} as const

export const DEBOUNCE_MS = {
  SEARCH: 300,
} as const
