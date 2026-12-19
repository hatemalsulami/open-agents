// Selector lists cover both the older grid markup and the newer "lockup" cards.
// NOT yet verified against the live site — the first real run decides.
const TITLE_LINK = [
    'a#video-title-link',
    'a.yt-lockup-metadata-view-model__title',
    'a.yt-lockup-metadata-view-model-wiz__title',
    'a#video-title',
];
export const youtubeSubscriptions = {
    id: 'youtube.subscriptions',
    version: 1,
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
            title: { sel: TITLE_LINK },
            url: { sel: TITLE_LINK, attr: 'href' },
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
