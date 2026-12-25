// Reads the Following page: videos from the accounts the user follows. NOT
// yet verified against the live site; the selectors are written from how the
// page is known to be built and each has fallbacks. The page plays one video
// at a time and often has no link to it, so the address is worked out from
// the player's id when a link is missing.
export const tiktokFollowing = {
    id: 'tiktok.following',
    version: 1,
    title: 'TikTok following',
    site: 'tiktok.com',
    kind: 'read',
    source: {
        url: 'https://www.tiktok.com/following',
        waitFor: '[data-e2e="recommend-list-item-container"], article',
        timeoutMs: 15000,
        scrolls: 10,
        // Signed out, the top bar carries a sign-in button.
        signedOut: { sel: '#header-login-button, [data-e2e="top-login-button"]' },
    },
    extract: {
        items: '[data-e2e="recommend-list-item-container"], article',
        limit: 30,
        key: 'url',
        fields: {
            videoId: { sel: '[id^="xgwrapper-"]', attr: 'id' },
            url: {
                sel: 'a[href*="/video/"]',
                attr: 'href',
                fallback: { from: 'videoId', match: '(\\d{15,})', to: 'https://www.tiktok.com/@/video/$1' },
            },
            author: {
                sel: ['[data-e2e="video-author-uniqueid"]', '[data-e2e="video-author-avatar"] + * a', 'a[href^="/@"]'],
            },
            text: { sel: ['[data-e2e="video-desc"]', '[data-e2e="browse-video-desc"]', 'h1'] },
            thumbnail: { sel: ['picture img', 'img[src*="tiktokcdn"]', 'img'], attr: 'src' },
        },
    },
    contract: {
        minItems: 2,
        minValidRatio: 0.6,
        fields: {
            url: { type: 'url', pattern: 'tiktok\\.com/.*/video/\\d+' },
            videoId: { type: 'string', required: false },
            author: { type: 'string', required: false },
            text: { type: 'string', required: false },
            thumbnail: { type: 'url', required: false },
        },
    },
    // The site's own player, alone.
    view: { match: '/video/(\\d+)', to: 'https://www.tiktok.com/player/v1/$1?autoplay=1', shape: 'tall' },
};
