// Verified against the live site on 2026-12-19. YouTube renames its classes
// often, so the title and link are found by structure (the card's heading and
// the link inside it), with the older id-based names kept as fallbacks.
// Ad cards have no heading, so the contract drops them.
const TITLE = ['h3 a', 'a#video-title-link', 'h3'];
const LINK = ['h3 a[href]', 'a[href*="/watch?v="]', 'a[href*="/shorts/"]'];
export const youtubeSubscriptions = {
    id: 'youtube.subscriptions',
    version: 4,
    title: 'YouTube subscriptions',
    site: 'youtube.com',
    kind: 'read',
    source: {
        url: 'https://www.youtube.com/feed/subscriptions',
        waitFor: ['ytd-rich-item-renderer', 'ytd-grid-video-renderer'],
        timeoutMs: 15000,
        scrolls: 1,
        // Signed out, the page keeps its address and shows a "Sign in" prompt.
        signedOut: { sel: 'ytd-button-renderer a[href*="ServiceLogin"]' },
    },
    extract: {
        items: ['ytd-rich-item-renderer', 'ytd-grid-video-renderer'],
        limit: 40,
        fields: {
            title: { sel: TITLE },
            url: { sel: LINK, attr: 'href' },
            channel: {
                sel: ['ytd-channel-name a', 'a[href^="/@"]', '.yt-content-metadata-view-model__metadata-row a'],
            },
            // Pictures below the screen never load in a background tab, so the
            // address is worked out from the video's own address when it is missing.
            thumbnail: {
                sel: ['a#thumbnail img', 'yt-thumbnail-view-model img', 'img'],
                attr: 'src',
                fallback: { from: 'url', match: '(?:[?&]v=|/shorts/)([\\w-]{11})', to: 'https://i.ytimg.com/vi/$1/mqdefault.jpg' },
            },
        },
    },
    contract: {
        minItems: 3,
        minValidRatio: 0.6,
        fields: {
            title: { type: 'string', minLength: 2 },
            url: { type: 'url', pattern: 'youtube\\.com/(watch\\?v=|shorts/)' },
            channel: { type: 'string', required: false },
            thumbnail: { type: 'url', required: false },
        },
    },
    // The site's own player, alone.
    view: {
        match: '(?:[?&]v=|/shorts/)([\\w-]{11})',
        to: 'https://www.youtube.com/embed/$1?autoplay=1',
        shape: 'wide',
        referer: 'https://www.youtube.com/',
    },
};
