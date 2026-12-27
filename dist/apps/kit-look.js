// The look check: what a person would see wrong on an app's page, found by
// reading its layout and computed styles. Like installUi it runs in the
// sandbox as text, beside the functions of KIT_MATH.
import { contrastOf, layColour, readColour } from './kit-math.js';
export function lookAtPage() {
    const report = { width: innerWidth, overflow: [], clipped: [], small: [], contrast: [], unsized: [] };
    const root = document.documentElement;
    if (!document.body)
        return report;
    const add = (list, text) => { if (list.length < 6 && !list.includes(text))
        list.push(text); };
    const name = (node) => {
        const said = (node.getAttribute('aria-label') || node.innerText || node.getAttribute('placeholder') || '').replace(/\s+/g, ' ').trim();
        const kind = [...node.classList].slice(0, 2).join('.');
        return `<${node.tagName.toLowerCase()}${node.id ? `#${node.id}` : ''}${kind ? `.${kind}` : ''}>${said ? ` "${said.slice(0, 40)}"` : ''}`;
    };
    // Nothing may be half-way through a change of colour while it is read.
    const still = document.createElement('style');
    still.textContent = '*,*::before,*::after{transition:none!important;animation:none!important}';
    document.head.append(still);
    const theme = root.getAttribute('data-theme');
    try {
        const all = [...document.body.querySelectorAll('*')].filter((node) => !node.closest('svg, script, style, template') && !node.closest('.oa-hidden')).slice(0, 4000);
        const seen = all.filter((node) => { const box = node.getBoundingClientRect(); return box.width > 0 && box.height > 0 && getComputedStyle(node).visibility === 'visible'; });
        const ownText = (node) => [...node.childNodes].some((child) => child.nodeType === 3 && child.nodeValue?.trim());
        // A box that scrolls, or hides on purpose, may hold more than fits.
        const holder = (node) => { for (let up = node.parentElement; up && up !== document.body; up = up.parentElement)
            if (getComputedStyle(up).overflowX !== 'visible')
                return up; return null; };
        for (const node of seen) {
            const style = getComputedStyle(node);
            const box = node.getBoundingClientRect();
            if ((box.right > innerWidth + 1 || box.left < -1) && !holder(node) && style.position !== 'fixed') {
                const inner = [...node.children].some((child) => { const part = child.getBoundingClientRect(); return part.right > innerWidth + 1 || part.left < -1; });
                if (!inner)
                    add(report.overflow, `${name(node)} reaches ${Math.round(Math.max(box.right - innerWidth, -box.left))}px past the edge`);
            }
            const cuts = /hidden|clip/;
            const marked = style.textOverflow === 'ellipsis' || (style.webkitLineClamp && style.webkitLineClamp !== 'none');
            if (!marked && node.innerText?.trim() && !/^(input|textarea|select|img|video|canvas)$/i.test(node.tagName)) {
                const wide = cuts.test(style.overflowX) && node.scrollWidth > node.clientWidth + 2;
                const tall = cuts.test(style.overflowY) && node.scrollHeight > node.clientHeight + 4;
                if (wide || tall)
                    add(report.clipped, `${name(node)} cuts off ${wide ? 'the end of a line' : 'its last lines'}`);
            }
            if (node.tagName === 'IMG' && !(node.getAttribute('width') && node.getAttribute('height'))) {
                const sizes = node.computedStyleMap?.();
                const height = sizes?.get('height')?.toString();
                if (height === 'auto' && style.aspectRatio === 'auto')
                    add(report.unsized, name(node));
            }
        }
        for (const node of seen) {
            if (!node.matches('button, a[href], input, select, textarea, summary, [role="button"], [role="tab"], [role="checkbox"], [role="switch"], [role="link"], [onclick]'))
                continue;
            if (node.disabled)
                continue;
            const target = (node.matches('input[type="checkbox"], input[type="radio"]') && node.closest('label')) || node;
            const box = target.getBoundingClientRect();
            // A larger area laid over the element with ::after counts as part of it.
            const after = getComputedStyle(target, '::after');
            const laid = after.content !== 'none' && after.position === 'absolute' ? [parseFloat(after.width) || 0, parseFloat(after.height) || 0] : [0, 0];
            const [width, height] = [Math.max(box.width, laid[0] ?? 0), Math.max(box.height, laid[1] ?? 0)];
            if (width < 39.5 || height < 39.5)
                add(report.small, `${name(node)} is ${Math.round(width)}×${Math.round(height)}`);
        }
        // Text on its ground, in this theme and, when the page's own rules do not
        // depend on the system's setting, in the other one too.
        const wrote = [...document.querySelectorAll('style')].slice(1).some((style) => style !== still && style.id !== 'oa-theme' && /prefers-color-scheme/.test(style.textContent ?? ''));
        const now = matchMedia('(prefers-color-scheme: dark)').matches && theme !== 'light' ? 'dark' : theme === 'dark' ? 'dark' : 'light';
        const written = seen.filter((node) => (ownText(node) || node.matches('input, textarea, select')) && !node.closest(':disabled')).slice(0, 700);
        for (const mode of wrote ? [now] : ['light', 'dark']) {
            if (!wrote)
                root.setAttribute('data-theme', mode);
            const grounds = new Map();
            const page = readColour(getComputedStyle(root).getPropertyValue('--oa-bg')) ?? [255, 255, 255, 1];
            const groundOf = (node) => {
                if (!node)
                    return page;
                const kept = grounds.get(node);
                if (kept !== undefined)
                    return kept;
                const style = getComputedStyle(node);
                const own = readColour(style.backgroundColor);
                let ground = null;
                // A picture behind the text cannot be judged from its styles.
                if (own && !(/url\(|gradient/.test(style.backgroundImage) && node.tagName !== 'SELECT')) {
                    if (own[3] >= 0.999)
                        ground = own;
                    else {
                        const under = groundOf(style.position === 'fixed' ? null : node.parentElement);
                        ground = under && layColour(own, under);
                    }
                }
                grounds.set(node, ground);
                return ground;
            };
            for (const node of written) {
                const style = getComputedStyle(node);
                const ink = readColour(style.color);
                const ground = groundOf(node);
                if (!ink || !ground)
                    continue;
                // A picture laid over (a play mark, a length) stands on the picture, not on its parent.
                if (style.position === 'absolute' && (readColour(style.backgroundColor)?.[3] ?? 0) < 0.5)
                    continue;
                let seenThrough = 1;
                for (let up = node; up; up = up.parentElement)
                    seenThrough *= Number(getComputedStyle(up).opacity);
                const size = parseFloat(style.fontSize);
                const need = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
                const ratio = contrastOf(layColour([ink[0], ink[1], ink[2], ink[3] * seenThrough], ground), ground);
                if (ratio < need - 0.05)
                    add(report.contrast, `${name(node)} ${ratio.toFixed(1)}:1 in the ${mode} theme (needs ${need}:1)`);
            }
        }
    }
    finally {
        if (theme === null)
            root.removeAttribute('data-theme');
        else
            root.setAttribute('data-theme', theme);
        still.remove();
    }
    return report;
}
