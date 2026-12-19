// Reads the "Following" tab of the home timeline: accounts the user chose, in
// order, without the recommendation feed. Verified against the live site on
// 2026-12-19. X keeps only the posts near the viewport in the page, so one run
// returns a screenful, not the whole timeline.
export const xFollowing = {
    id: 'x.following',
    version: 1,
    title: 'X — recent posts from accounts you follow',
    site: 'x.com',
    kind: 'read',
    source: {
        url: 'https://x.com/home',
        waitFor: 'article[data-testid="tweet"]',
        timeoutMs: 15000,
        clickFirst: ['[role="tablist"] [role="presentation"]:nth-child(2) [role="tab"]'],
        scrolls: 2,
    },
    extract: {
        items: 'article[data-testid="tweet"]',
        limit: 40,
        fields: {
            author: { sel: '[data-testid="User-Name"]' },
            text: { sel: '[data-testid="tweetText"]' },
            url: { sel: ['a[href*="/status/"]:has(time)', 'a[href*="/status/"]'], attr: 'href' },
            postedAt: { sel: 'time', attr: 'datetime' },
        },
    },
    contract: {
        minItems: 3,
        minValidRatio: 0.6,
        fields: {
            author: { type: 'string', minLength: 2 },
            url: { type: 'url', pattern: '/status/\\d+' },
            // Image-only posts and reposts without comment have no text.
            text: { type: 'string', required: false },
            postedAt: { type: 'string', required: false, pattern: '^\\d{4}-\\d{2}-\\d{2}T' },
        },
    },
};
