// Verified against the live site on 2026-12-19. YouTube renames its classes
// often, so the title and link are found by structure (the card's heading and
// the link inside it), with the older id-based names kept as fallbacks.
// Ad cards have no heading, so the contract drops them.
const TITLE = ['h3 a', 'a#video-title-link', 'h3'];
const LINK = ['h3 a[href]', 'a[href*="/watch?v="]', 'a[href*="/shorts/"]'];
export const youtubeSubscriptions = {
    id: 'youtube.subscriptions',
    version: 2,
    title: 'YouTube — latest videos from your subscriptions',
    site: 'youtube.com',
    kind: 'read',
    source: {
        url: 'https://www.youtube.com/feed/subscriptions',
        waitFor: ['ytd-rich-item-renderer', 'ytd-grid-video-renderer'],
        timeoutMs: 15000,
        scrolls: 1,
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
            thumbnail: { sel: ['a#thumbnail img', 'yt-thumbnail-view-model img', 'img'], attr: 'src' },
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
};
