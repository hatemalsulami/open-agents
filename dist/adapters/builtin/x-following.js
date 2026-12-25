// Reads the "Following" tab of the home timeline: accounts the user chose, in
// order, without the recommendation feed. Verified against the live site on
// 2026-12-19. X keeps only the posts near the screen in the page, so posts are
// collected while stepping down it and told apart by their link. X also shows
// posts machine-translated, with a control before the text that brings the
// original back; it is found by its place, not its label, which is translated.
export const xFollowing = {
    id: 'x.following',
    version: 3,
    title: 'X following',
    site: 'x.com',
    kind: 'read',
    source: {
        url: 'https://x.com/home',
        waitFor: 'article[data-testid="tweet"]',
        timeoutMs: 15000,
        clickFirst: ['[role="tablist"] [role="presentation"]:nth-child(2) [role="tab"]'],
        scrolls: 12,
        // Signed out, /home goes to the front page, which has the sign-in form.
        signedOut: { url: '^https://(x|twitter)\\.com/($|\\?|login|i/flow/login)' },
    },
    extract: {
        items: 'article[data-testid="tweet"]',
        limit: 40,
        key: 'url',
        clickEach: 'div:has(+ [data-testid="tweetText"]) > button',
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
    // The site's own embeddable post.
    view: { match: '/status/(\\d+)', to: 'https://platform.twitter.com/embed/Tweet.html?id=$1&dnt=true', shape: 'card' },
};
