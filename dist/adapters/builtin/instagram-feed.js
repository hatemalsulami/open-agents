// Reads the home feed: posts from the accounts the user follows. NOT yet
// verified against the live site; the selectors are written from how the
// page is known to be built and each has fallbacks. If a run fails, the
// contract says so plainly instead of showing wrong items.
export const instagramFeed = {
    id: 'instagram.feed',
    version: 1,
    title: 'Instagram feed',
    site: 'instagram.com',
    kind: 'read',
    source: {
        url: 'https://www.instagram.com/',
        waitFor: 'article',
        timeoutMs: 15000,
        scrolls: 8,
        // Signed out, the front page is the sign-in form.
        signedOut: { url: '/accounts/login', sel: 'input[name="username"]' },
    },
    extract: {
        items: 'article',
        limit: 30,
        key: 'url',
        fields: {
            url: {
                sel: ['a[href*="/p/"]:has(time)', 'a[href*="/reel/"]:has(time)', 'a[href*="/p/"]', 'a[href*="/reel/"]'],
                attr: 'href',
            },
            author: {
                sel: [
                    'header a[role="link"]:not(:has(img))',
                    'a[role="link"][href^="/"]:not([href*="/p/"]):not([href*="/reel/"]):not(:has(img))',
                ],
            },
            text: { sel: ['h1[dir="auto"]', 'span[dir="auto"] > span[dir="auto"]', 'ul li span[dir="auto"]'] },
            thumbnail: {
                sel: ['img[srcset]:not([alt*="profile picture"])', 'img[src*="cdninstagram"]:not([alt*="profile picture"])', 'video'],
                attr: 'src',
            },
            postedAt: { sel: 'time', attr: 'datetime' },
        },
    },
    contract: {
        minItems: 2,
        minValidRatio: 0.6,
        fields: {
            url: { type: 'url', pattern: 'instagram\\.com/.*(p|reel)/' },
            author: { type: 'string', required: false },
            text: { type: 'string', required: false },
            thumbnail: { type: 'url', required: false },
            postedAt: { type: 'string', required: false, pattern: '^\\d{4}-\\d{2}-\\d{2}T' },
        },
    },
    // The site's own embeddable post.
    view: { match: 'instagram\\.com/(?:[^/]+/)?(p|reel)/([\\w-]+)', to: 'https://www.instagram.com/$1/$2/embed/', shape: 'card' },
};
