// Inline players: the site's own embeddable player, drawn by the host page
// over a box the app marked. The app never names the frame's address; it is
// worked out here from the item's address, for the sites listed below only.
/** How many players one app may have on screen at a time. */
export const PLAYER_LIMIT = 3;
/** The sites the official players are served from. */
export const PLAYER_SITES = ['youtube.com', 'twitter.com', 'instagram.com', 'tiktok.com'];
/** Said to the app when an address has no player, so it can fall back. */
export const PLAYER_REFUSED = 'This address has no inline player (only YouTube, X, Instagram and TikTok items do). Show it with oa.view(url) instead.';
const YOUTUBE_ID = /^[\w-]{11}$/;
const NUMBER_ID = /^\d{5,25}$/;
const SHORT_ID = /^[\w-]{5,40}$/;
/**
 * The official embed for an item's address, or undefined when the address is
 * not a YouTube video, an X post, an Instagram post or reel, or a TikTok video.
 */
export function playerAddress(address) {
    let url;
    try {
        url = new URL(address);
    }
    catch {
        return undefined;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:')
        return undefined;
    const host = url.hostname.toLowerCase().replace(/^(www|m|mobile)\./, '');
    const parts = url.pathname.split('/').filter(Boolean);
    if (host === 'youtube.com' || host === 'music.youtube.com' || host === 'youtu.be') {
        const id = host === 'youtu.be' ? parts[0]
            : parts[0] === 'watch' ? url.searchParams.get('v')
                : parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live' ? parts[1]
                    : undefined;
        if (!id || !YOUTUBE_ID.test(id))
            return undefined;
        return { site: 'youtube', url: `https://www.youtube.com/embed/${id}?autoplay=1`, referer: 'https://www.youtube.com/' };
    }
    if (host === 'x.com' || host === 'twitter.com') {
        const at = parts.indexOf('status');
        const id = at >= 1 ? parts[at + 1] : undefined;
        if (!id || !NUMBER_ID.test(id))
            return undefined;
        return { site: 'x', url: `https://platform.twitter.com/embed/Tweet.html?id=${id}` };
    }
    if (host === 'instagram.com') {
        const at = parts.findIndex((part) => part === 'p' || part === 'reel' || part === 'reels');
        const id = at >= 0 && at <= 1 ? parts[at + 1] : undefined;
        if (!id || !SHORT_ID.test(id))
            return undefined;
        return { site: 'instagram', url: `https://www.instagram.com/${parts[at] === 'p' ? 'p' : 'reel'}/${id}/embed` };
    }
    if (host === 'tiktok.com') {
        const id = parts[0]?.startsWith('@') && parts[1] === 'video' ? parts[2] : undefined;
        if (!id || !NUMBER_ID.test(id))
            return undefined;
        return { site: 'tiktok', url: `https://www.tiktok.com/embed/v2/${id}` };
    }
    return undefined;
}
const SPAN = 100_000;
/** Reads the box an app sent. Anything that is not a visible rectangle is refused. */
export function readPlayerBox(value, call = 'oa.player') {
    const box = typeof value === 'object' && value !== null ? value : {};
    const number = (key) => {
        const found = box[key];
        if (typeof found !== 'number' || !Number.isFinite(found))
            throw new Error(`${call} needs an element that is on the page.`);
        return Math.max(-SPAN, Math.min(SPAN, found));
    };
    const width = number('width');
    const height = number('height');
    if (width < 1 || height < 1)
        throw new Error(`${call} needs an element that is on the page and has a size.`);
    const upTo = (key, most) => {
        const found = box[key];
        return typeof found === 'number' && Number.isFinite(found) ? Math.max(0, Math.min(most, found)) : 0;
    };
    return { x: number('x'), y: number('y'), width, height, radius: upTo('radius', 48), cutTop: upTo('cutTop', height), cutBottom: upTo('cutBottom', height), covered: box.covered === true };
}
