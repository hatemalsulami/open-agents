// Which site a page belongs to. Notes are kept per registrable host, so
// www.shop.com and admin.shop.com share theirs. The full public suffix list
// is thousands of lines; this carries the endings that matter here. A missing
// one means two sites under it would share notes, so hosting services, where
// each name is somebody else's site, are listed too.
const SECOND_LEVEL = new Set(['ac', 'co', 'com', 'edu', 'gov', 'gob', 'med', 'mil', 'net', 'ne', 'nom', 'or', 'org', 'pub', 'sch']);
const HOSTED = [
    'github.io', 'gitlab.io', 'vercel.app', 'netlify.app', 'pages.dev', 'workers.dev', 'web.app', 'firebaseapp.com', 'herokuapp.com',
    'onrender.com', 'fly.dev', 'azurewebsites.net', 'cloudfront.net', 'amazonaws.com', 'appspot.com', 'run.app', 'myshopify.com',
    'blogspot.com', 'wordpress.com', 'notion.site', 'webflow.io', 'framer.website', 'zendesk.com', 'atlassian.net', 'sharepoint.com',
];
/** The site notes are kept under for a page's address, or '' for a page that is not a website. */
export function siteOf(address) {
    let url;
    try {
        url = new URL(address);
    }
    catch {
        return '';
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:')
        return '';
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    // On this computer or a bare address, each port is a different site.
    if (!host.includes('.') || /^[\d.]+$/.test(host) || host.startsWith('['))
        return url.host.toLowerCase();
    const labels = host.split('.');
    if (labels.length <= 2)
        return host;
    const hosted = HOSTED.find((suffix) => host.endsWith(`.${suffix}`));
    const suffixLabels = hosted
        ? hosted.split('.').length
        : (labels.at(-1) ?? '').length === 2 && SECOND_LEVEL.has(labels.at(-2) ?? '')
            ? 2
            : 1;
    return labels.slice(-(suffixLabels + 1)).join('.');
}
