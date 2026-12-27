// The look of every app: design tokens, then one block per component.
//
// It belongs to the same family as OpenAgent's own panel: violet ink on a cool
// paper, one coloured mark per source. Pictures lead and are not boxed in; only
// things read as a unit (a text post, a table, a chart, a form) sit on a
// surface. Radii follow size: 8 controls and pictures, 12 surfaces, 18 windows.
//
// Dark values are written twice, for the system's setting and for
// data-theme="dark", so that the look check can read both themes at once.

const DARK = `--oa-bg:#100f17;--oa-surface:#191724;--oa-raised:#211e2f;--oa-soft:#242035;--oa-text:#eceaf5;--oa-muted:#a5a1b8;--oa-line:#2d2a3c;--oa-control:#787390;--oa-accent:#a99bff;--oa-accent-text:#15102e;--oa-good:#5fcb95;--oa-warn:#e5b454;--oa-danger:#f59a7c;--oa-series-1:#8b7bee;--oa-series-2:#d9701f;--oa-series-3:#0fa08e;--oa-series-4:#bf9110;--oa-shadow-1:0 1px 2px #0006;--oa-shadow-2:0 16px 48px #000a;color-scheme:dark`;

export const KIT_CSS = `
:root{--oa-bg:#f6f5fa;--oa-surface:#fff;--oa-raised:#fff;--oa-soft:#ebe8fa;--oa-text:#1a1826;--oa-muted:#5f5c72;--oa-line:#e0deea;--oa-control:#8a869d;--oa-accent:#5b47d6;--oa-accent-text:#fff;--oa-good:#17693f;--oa-warn:#7d5200;--oa-danger:#a83a20;--oa-series-1:#5b47d6;--oa-series-2:#d9701f;--oa-series-3:#0a9a86;--oa-series-4:#b98a00;--oa-shadow-1:0 1px 2px #1a182614;--oa-shadow-2:0 16px 48px #1a182633;
--oa-1:4px;--oa-2:8px;--oa-3:12px;--oa-4:16px;--oa-5:24px;--oa-6:32px;--oa-7:48px;--oa-gap:16px;
--oa-radius-s:8px;--oa-radius:12px;--oa-radius-l:18px;
--oa-font:system-ui,-apple-system,"SF Arabic","Segoe UI","Noto Sans Arabic","Geeza Pro",Tahoma,sans-serif;
--oa-size-xs:12px;--oa-size-s:13px;--oa-size:15px;--oa-size-m:17px;--oa-size-l:21px;--oa-size-xl:28px;--oa-leading:1.5;color-scheme:light}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){${DARK}}}
:root[data-theme="dark"]{${DARK}}
:root[dir="rtl"]{--oa-leading:1.65}
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;scroll-padding-block:124px 24px}
body{margin:0;background:var(--oa-bg);color:var(--oa-text);font:var(--oa-size)/var(--oa-leading) var(--oa-font);overflow-wrap:anywhere}
h1,h2,h3,h4,p,figure,dl,dd{margin:0}
button,input,select,textarea{font:inherit;color:inherit}
button{cursor:pointer}
[hidden]{display:none!important}
:focus-visible{outline:2px solid var(--oa-accent);outline-offset:2px}
.oa-hidden{position:absolute;inline-size:1px;block-size:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.oa-icon{inline-size:18px;block-size:18px;flex:none;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}
[dir="rtl"] .oa-icon.turns{transform:scaleX(-1)}

/* page */
.oa-bar{position:sticky;inset-block-start:0;z-index:5;padding-inline:var(--oa-gap);background:var(--oa-bg);border-block-end:1px solid var(--oa-line);display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;padding-block:10px}
.oa-bar h1{font-size:var(--oa-size-l);font-weight:700;line-height:1.3;margin-inline-end:auto;min-inline-size:0}
.oa-page>.oa-bar{display:block;padding-block:0}
.oa-bar-row{display:flex;align-items:center;gap:12px;min-block-size:56px;padding-block:8px;max-inline-size:1280px;margin-inline:auto}
.oa-bar-words{flex:1;min-inline-size:0}
.oa-bar-words p{color:var(--oa-muted);font-size:var(--oa-size-s)}
.oa-bar .oa-tabs{max-inline-size:1280px;margin-inline:auto;border:0}
.oa-main{padding:var(--oa-gap);padding-block-end:var(--oa-7);max-inline-size:1312px;margin-inline:auto;display:grid;grid-template-columns:minmax(0,1fr);gap:var(--oa-5);align-content:start}
.oa-page>.oa-main{gap:var(--oa-3);padding-block-start:var(--oa-3)}
.oa-body>.oa-sources{margin-block-end:-12px}
.oa-body{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--oa-5);align-content:start}
.oa-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.oa-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.oa-section{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--oa-3)}
.oa-section>h2,.oa-section-head{display:flex;align-items:center;gap:8px;font-size:var(--oa-size-m);font-weight:700;line-height:1.35}
.oa-section-head h2{font-size:inherit}
.oa-section-head .oa-count{margin-inline-end:auto}
.oa-count{color:var(--oa-muted);font-size:var(--oa-size-s);font-weight:500;font-variant-numeric:tabular-nums}
/* A page of words and lists reads best in a column; grids, tables and numbers take the full width. */
.oa-body:not(:has(.oa-grid,.oa-table-box,.oa-split,.oa-stats,.oa-columns,.oa-chart)){max-inline-size:860px;inline-size:100%;margin-inline:auto}
.oa-page:has(.oa-body:not(:has(.oa-grid,.oa-table-box,.oa-split,.oa-stats,.oa-columns,.oa-chart))) .oa-bar-row{max-inline-size:860px}
.oa-groups{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--oa-5)}
.oa-brief{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;padding:var(--oa-4) var(--oa-5);background:var(--oa-surface);border:1px solid var(--oa-line);border-inline-start:3px solid var(--oa-accent);border-radius:var(--oa-radius)}
.oa-brief-label{color:var(--oa-accent);font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase}
.oa-brief h2{font-size:var(--oa-size-l);font-weight:700;line-height:1.35;text-align:start}
.oa-brief ul{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.oa-brief li{position:relative;padding-inline-start:18px;line-height:1.5;text-align:start}
.oa-brief li::before{content:"";position:absolute;inset-inline-start:2px;inset-block-start:.62em;inline-size:6px;block-size:6px;border-radius:50%;background:var(--oa-accent)}
.oa-brief li .oa-open{min-block-size:40px;text-align:start}
.oa-surface{background:var(--oa-surface);border:1px solid var(--oa-line);border-radius:var(--oa-radius);padding:var(--oa-4);min-inline-size:0}
.oa-split{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));gap:var(--oa-5) var(--oa-gap);align-items:start}
.oa-split>*{min-inline-size:0}
.oa-split>.oa-chart{align-self:stretch;align-content:start}

/* controls */
.oa-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-block-size:40px;padding:7px 14px;border:1px solid var(--oa-control);border-radius:var(--oa-radius-s);background:var(--oa-surface);color:var(--oa-text);font-weight:600;font-size:14px;line-height:1.35;text-align:center}
.oa-btn:hover{background:var(--oa-soft)}
.oa-btn:disabled{opacity:.55;cursor:default}
.oa-btn.primary{background:var(--oa-accent);border-color:var(--oa-accent);color:var(--oa-accent-text)}
.oa-btn.primary:hover{background:color-mix(in srgb,var(--oa-accent) 88%,var(--oa-text))}
.oa-btn.quiet{border-color:transparent;background:transparent}
.oa-btn.quiet:hover{background:var(--oa-soft)}
.oa-btn.danger{border-color:var(--oa-danger);color:var(--oa-danger)}
.oa-btn.only{inline-size:40px;padding:0;flex:none}
.oa-btn[aria-pressed="true"]{color:var(--oa-accent)}
.oa-btn[aria-pressed="true"] .oa-icon{fill:currentColor}
.oa-btn[aria-busy="true"] .oa-icon{animation:oa-turn 1s linear infinite}
@keyframes oa-turn{to{rotate:360deg}}
.oa-chips{display:flex;flex-wrap:wrap;gap:8px}
.oa-chip{display:inline-flex;align-items:center;gap:7px;min-block-size:40px;min-inline-size:44px;justify-content:center;padding:6px 13px;border:1px solid var(--oa-line);border-radius:999px;background:var(--oa-surface);color:var(--oa-text);font-size:14px;line-height:1.35}
.oa-chip:hover{border-color:var(--oa-control)}
.oa-chip[aria-pressed="true"]{background:var(--oa-text);border-color:var(--oa-text);color:var(--oa-bg)}
.oa-chip[aria-pressed="true"] .oa-count{color:inherit}
.oa-tabs{display:flex;gap:4px;overflow-x:auto;scrollbar-width:none;border-block-end:1px solid var(--oa-line)}
.oa-tab{flex:none;display:inline-flex;align-items:center;gap:7px;min-block-size:44px;min-inline-size:44px;justify-content:center;padding:8px 12px;border:0;border-block-end:2px solid transparent;background:none;color:var(--oa-muted);font-weight:600;font-size:14px;line-height:1.35}
.oa-tab:hover{color:var(--oa-text)}
.oa-tab[aria-selected="true"]{color:var(--oa-text);border-block-end-color:var(--oa-accent)}
.oa-tab:focus-visible{outline-offset:-3px;border-radius:var(--oa-radius-s)}
.oa-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px}
.oa-toolbar .oa-search{flex:1 1 220px;max-inline-size:420px}
.oa-toolbar .oa-end{margin-inline-start:auto}
.oa-input{min-block-size:40px;min-inline-size:0;inline-size:100%;padding:7px 12px;border:1px solid var(--oa-control);border-radius:var(--oa-radius-s);background:var(--oa-surface);color:var(--oa-text)}
.oa-bar>.oa-input,.oa-row>.oa-input{flex:1 1 200px;inline-size:auto}
.oa-input:focus-visible{outline-offset:-1px;border-color:var(--oa-accent)}
.oa-input::placeholder{color:var(--oa-muted);opacity:1}
.oa-input[aria-invalid="true"]{border-color:var(--oa-danger)}
textarea.oa-input{min-block-size:96px;resize:vertical;display:block}
select.oa-input{appearance:none;padding-inline-end:34px;text-overflow:ellipsis;background-image:linear-gradient(45deg,transparent 50%,var(--oa-muted) 50%),linear-gradient(-45deg,transparent 50%,var(--oa-muted) 50%);background-size:5px 5px;background-repeat:no-repeat;background-position:right 17px center,right 12px center}
[dir="rtl"] select.oa-input{background-position:left 12px center,left 17px center}
.oa-select{display:inline-flex;align-items:center;gap:8px;color:var(--oa-muted);font-size:var(--oa-size-s);min-inline-size:0;max-inline-size:100%}
.oa-select>span{flex:none}
.oa-select .oa-input{inline-size:auto;font-size:14px;color:var(--oa-text)}
.oa-search{position:relative;display:block}
.oa-search .oa-icon{position:absolute;inset-inline-start:12px;inset-block-start:11px;color:var(--oa-muted);pointer-events:none}
.oa-search .oa-input{padding-inline-start:38px}

/* source mark */
.oa-source{display:inline-flex;align-items:center;gap:6px;font-size:var(--oa-size-s);font-weight:600;line-height:1.35;min-inline-size:0}
.oa-tile{display:inline-grid;place-items:center;inline-size:18px;block-size:18px;flex:none;border-radius:5px;background:var(--tile,#55516b);color:#fff;font-size:11px;font-weight:700;line-height:1}
.oa-sources{display:flex;flex-wrap:wrap;align-items:center;gap:6px 18px;color:var(--oa-muted);font-size:var(--oa-size-s)}
.oa-sources .oa-source{color:var(--oa-text)}
.oa-sources>span{display:inline-flex;flex-wrap:wrap;align-items:center;gap:2px 8px}

/* cards and rows */
/* Words keep their own direction, but every line starts where the page starts. */
.oa-open,.oa-title,.oa-text,.oa-problem p{text-align:-webkit-match-parent}
.oa-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,250px),1fr));gap:var(--oa-5) var(--oa-gap)}
.oa-thumb{display:block;inline-size:100%;aspect-ratio:16/9;object-fit:cover;border-radius:var(--oa-radius-s);background:var(--oa-line)}
.oa-thumb.tall{aspect-ratio:9/16}
.oa-thumb.square{aspect-ratio:1}
.oa-media{position:relative;display:flex;flex-direction:column;gap:10px;min-inline-size:0;text-align:start}
.oa-media-picture{position:relative;display:block;inline-size:100%;padding:0;border:0;background:none;border-radius:var(--oa-radius-s);z-index:1}
.oa-media-picture .oa-play,.oa-media-picture .oa-length{position:absolute;pointer-events:none;background:#15131fd9;color:#fff}
.oa-play{inset-block-end:8px;inset-inline-start:8px;display:grid;place-items:center;inline-size:36px;block-size:36px;border-radius:999px}
.oa-play .oa-icon{fill:currentColor;inline-size:16px;block-size:16px}
.oa-media-picture:hover .oa-play{background:var(--oa-accent);color:var(--oa-accent-text)}
.oa-length{inset-block-end:8px;inset-inline-end:8px;padding:1px 6px;border-radius:5px;font-size:var(--oa-size-xs);font-weight:600;font-variant-numeric:tabular-nums}
.oa-media-body{display:flex;flex-direction:column;gap:6px;min-inline-size:0;flex:1}
.oa-media.words{padding:var(--oa-4);background:var(--oa-surface);border:1px solid var(--oa-line);border-radius:var(--oa-radius)}
.oa-media h3{font-size:var(--oa-size);font-weight:650;line-height:1.4}
.oa-media.words h3{font-size:var(--oa-size-m);font-weight:500;line-height:1.5}
.oa-open{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden;inline-size:100%;padding:0;border:0;background:none;color:inherit;font:inherit}
.oa-media.words .oa-open{-webkit-line-clamp:7}
/* The whole card is the button's target; the ring goes round the card. */
.oa-open::after{content:"";position:absolute;inset:0;border-radius:var(--oa-radius-s)}
.oa-open:focus-visible{outline:0}
.oa-open:focus-visible::after{outline:2px solid var(--oa-accent);outline-offset:3px}
.oa-media:hover .oa-open,.oa-item:hover .oa-open{text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:3px}
.oa-media .oa-text,.oa-item .oa-text{color:var(--oa-muted);font-size:14px;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden}
.oa-meta{display:flex;flex-wrap:wrap;align-items:center;gap:3px 12px;color:var(--oa-muted);font-size:var(--oa-size-s);line-height:1.45}
.oa-media .oa-actions{position:relative;z-index:1;margin-block-start:auto;margin-inline-start:-8px;gap:2px}
.oa-media .oa-actions .oa-btn,.oa-item .oa-actions .oa-btn{border-color:transparent;background:transparent;padding-inline:9px;font-size:var(--oa-size-s)}
.oa-media .oa-actions .oa-btn:hover,.oa-item .oa-actions .oa-btn:hover{background:var(--oa-soft)}
/* Seen: quieter, still readable, so the words change ink and only the picture fades. */
.oa-media.done h3,.oa-item.done h3,.oa-card.done{color:var(--oa-muted);font-weight:500}
.oa-media.done .oa-thumb,.oa-item.done .oa-thumb,.oa-card.done .oa-thumb{opacity:.6}
.oa-list{display:grid;grid-template-columns:minmax(0,1fr);gap:10px}
.oa-items{display:grid;grid-template-columns:minmax(0,1fr);background:var(--oa-surface);border:1px solid var(--oa-line);border-radius:var(--oa-radius)}
.oa-item{position:relative;display:flex;align-items:center;gap:12px;padding:12px var(--oa-4);min-block-size:56px;min-inline-size:0}
.oa-item+.oa-item{border-block-start:1px solid var(--oa-line)}
.oa-item .oa-thumb{inline-size:96px;flex:none}
.oa-item .oa-thumb.square{inline-size:48px}
.oa-item-body{flex:1;min-inline-size:0;display:grid;gap:3px}
.oa-item h3{font-size:var(--oa-size);font-weight:600;line-height:1.4}
.oa-item .oa-open{-webkit-line-clamp:2}
.oa-item-value{flex:none;font-weight:650;font-variant-numeric:tabular-nums}
.oa-item .oa-actions{position:relative;z-index:1;flex:none}
.oa-card{display:flex;flex-direction:column;gap:8px;padding:var(--oa-3);background:var(--oa-surface);border:1px solid var(--oa-line);border-radius:var(--oa-radius);color:inherit;text-align:start;min-inline-size:0}
button.oa-card,.oa-card[role="button"]{cursor:pointer}
button.oa-card:hover,.oa-card[role="button"]:hover{border-color:var(--oa-control)}
.oa-card.row{flex-direction:row;align-items:center}
.oa-card.row .oa-thumb{inline-size:132px;flex:none}
.oa-title{font-weight:650;font-size:var(--oa-size);line-height:1.4}
.oa-text{white-space:pre-wrap}
.oa-muted,.oa-status{color:var(--oa-muted)}
.oa-status{font-size:var(--oa-size-s)}
.oa-badge{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:6px;background:var(--oa-soft);color:var(--oa-text);font-size:var(--oa-size-xs);font-weight:600;line-height:1.5}
.oa-badge,.oa-source,.oa-btn{vertical-align:middle}
.oa-badge.good{color:var(--oa-good);background:color-mix(in srgb,var(--oa-good) 12%,var(--oa-surface))}
.oa-badge.warn{color:var(--oa-warn);background:color-mix(in srgb,var(--oa-warn) 13%,var(--oa-surface))}
.oa-badge.danger{color:var(--oa-danger);background:color-mix(in srgb,var(--oa-danger) 11%,var(--oa-surface))}
.oa-columns{display:flex;gap:var(--oa-gap);align-items:flex-start;overflow-x:auto;padding-block-end:8px;scroll-snap-type:x proximity}
.oa-column{flex:0 0 min(86vw,300px);display:grid;gap:10px;padding:12px;background:var(--oa-soft);border-radius:var(--oa-radius);scroll-snap-align:start;align-content:start;min-block-size:120px}
.oa-column>h2{font-size:14px;font-weight:700;display:flex;justify-content:space-between;gap:8px}
.oa-column.over{outline:2px dashed var(--oa-accent)}

/* numbers: one strip, divided by hairlines */
.oa-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr));gap:1px;background:var(--oa-line);border:1px solid var(--oa-line);border-radius:var(--oa-radius);overflow:hidden}
:not(.oa-stats)>.oa-stat{border:1px solid var(--oa-line);border-radius:var(--oa-radius)}
.oa-stat{display:grid;grid-template-columns:minmax(0,1fr) auto;align-content:start;gap:2px 12px;padding:14px var(--oa-4);background:var(--oa-surface);min-inline-size:0}
.oa-stat-label{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:2px 8px;color:var(--oa-muted);font-size:var(--oa-size-s)}
.oa-stat-value{font-size:var(--oa-size-xl);font-weight:650;line-height:1.25}
.oa-stat-trend{align-self:center;inline-size:72px;block-size:28px;overflow:visible}
.oa-stat-note{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:2px 8px;color:var(--oa-muted);font-size:var(--oa-size-s)}
.oa-delta{display:inline-flex;align-items:center;gap:3px;font-weight:650;color:var(--oa-text)}
.oa-delta .oa-icon{inline-size:14px;block-size:14px}
.oa-delta.good{color:var(--oa-good)}
.oa-delta.bad{color:var(--oa-danger)}

/* table */
.oa-table-wrap{container-type:inline-size;display:grid;grid-template-columns:minmax(0,1fr);gap:8px;min-inline-size:0}
.oa-table-box{overflow:auto;max-block-size:min(72vh,680px);background:var(--oa-surface);border:1px solid var(--oa-line);border-radius:var(--oa-radius)}
.oa-table{border-collapse:separate;border-spacing:0;inline-size:100%;font-size:14px}
.oa-table th{position:sticky;inset-block-start:0;z-index:1;background:var(--oa-surface);color:var(--oa-muted);font-size:var(--oa-size-s);font-weight:600;text-align:start;padding:0 14px;block-size:44px;border-block-end:1px solid var(--oa-control);white-space:nowrap}
.oa-table td{padding:10px 14px;border-block-end:1px solid var(--oa-line);vertical-align:top;text-align:start;min-inline-size:72px;max-inline-size:420px}
.oa-table tbody tr:last-child td{border-block-end:0}
.oa-table tbody tr:hover td{background:color-mix(in srgb,var(--oa-soft) 45%,var(--oa-surface))}
.oa-table .number{text-align:end;font-variant-numeric:tabular-nums;white-space:nowrap}
.oa-table .number .oa-sort{justify-content:flex-end}
.oa-sort{display:flex;align-items:center;gap:5px;inline-size:100%;min-block-size:44px;min-inline-size:44px;padding:0;border:0;background:none;color:inherit;font-weight:600;text-align:start}
.oa-sort .oa-icon{inline-size:14px;block-size:14px;opacity:0}
.oa-sort:hover .oa-icon{opacity:.6}
th[aria-sort="ascending"] .oa-sort,th[aria-sort="descending"] .oa-sort{color:var(--oa-text)}
th[aria-sort="ascending"] .oa-icon,th[aria-sort="descending"] .oa-icon{opacity:1}
.oa-link{display:inline-flex;align-items:center;min-block-size:40px;min-inline-size:40px;margin-block:-10px;padding:0;border:0;background:none;color:var(--oa-accent);font-weight:600;text-align:start}
.oa-link:hover{text-decoration:underline;text-underline-offset:3px}
.oa-table-wrap>.oa-select{display:none}
@container (max-width:560px){
.oa-table-wrap>.oa-select{display:flex}
.oa-table-box{max-block-size:none;overflow:visible}
.oa-table,.oa-table tbody{display:block}
.oa-table thead{display:none}
.oa-table tr{display:grid;gap:4px;padding:12px 14px;border-block-end:1px solid var(--oa-line)}
.oa-table tbody tr:last-child{border-block-end:0}
.oa-table td,.oa-table td.number{display:flex;justify-content:space-between;gap:16px;padding:2px 0;border:0;max-inline-size:none;text-align:end;white-space:normal}
.oa-table td::before{content:attr(data-label);color:var(--oa-muted);font-weight:400;flex:none;max-inline-size:45%;text-align:start}
.oa-table td:first-child{font-weight:650;text-align:start}
.oa-table td:first-child::before{content:none}
.oa-table tbody tr:hover td{background:none}
.oa-table .oa-link{text-align:inherit}
}

/* chart */
.oa-chart{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;min-inline-size:0}
.oa-chart figcaption{display:grid;gap:2px}
.oa-chart figcaption strong{font-size:var(--oa-size);font-weight:650}
.oa-chart figcaption span{color:var(--oa-muted);font-size:var(--oa-size-s)}
.oa-legend{display:flex;flex-wrap:wrap;gap:4px 16px;font-size:var(--oa-size-s)}
.oa-legend span{display:inline-flex;align-items:center;gap:6px}
.oa-legend i{inline-size:12px;block-size:4px;border-radius:2px;background:var(--ink)}
.oa-legend.bar i{block-size:12px;border-radius:3px}
.oa-plot{position:relative;border-radius:var(--oa-radius-s)}
.oa-plot svg{display:block;inline-size:100%;block-size:100%;direction:ltr}
.oa-plot text{fill:var(--oa-muted);font-size:12px;font-family:var(--oa-font);font-variant-numeric:tabular-nums}
.oa-plot .grid{stroke:var(--oa-line);stroke-width:1}
.oa-plot .base{stroke:var(--oa-control);stroke-width:1}
.oa-plot .line{fill:none;stroke-width:2;stroke-linejoin:round;stroke-linecap:round}
.oa-plot .dot{stroke:var(--oa-surface);stroke-width:2}
.oa-plot .off{opacity:.4}
.oa-tip{position:absolute;inset-block-start:0;z-index:2;pointer-events:none;display:grid;gap:3px;max-inline-size:220px;padding:7px 10px;background:var(--oa-raised);border:1px solid var(--oa-line);border-radius:var(--oa-radius-s);box-shadow:var(--oa-shadow-2);font-size:var(--oa-size-s);line-height:1.4}
.oa-tip span{display:flex;align-items:center;gap:7px}
.oa-tip i{inline-size:9px;block-size:9px;border-radius:3px;background:var(--ink);flex:none}
.oa-tip b{margin-inline-start:auto;font-weight:650;font-variant-numeric:tabular-nums}
.oa-fold>summary{display:inline-flex;align-items:center;min-block-size:40px;color:var(--oa-muted);font-size:var(--oa-size-s);cursor:pointer;text-decoration:underline;text-underline-offset:3px}

/* form */
.oa-form{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--oa-4);max-inline-size:560px;border:0;margin:0;padding:0;min-inline-size:0}
.oa-field{display:grid;grid-template-columns:minmax(0,1fr);gap:5px}
.oa-field>label{font-size:14px;font-weight:600}
.oa-field .oa-help{color:var(--oa-muted);font-size:var(--oa-size-s)}
.oa-field .oa-wrong{color:var(--oa-danger);font-size:var(--oa-size-s);font-weight:600}
.oa-check{display:flex;align-items:center;gap:10px;min-block-size:40px;font-weight:500!important;cursor:pointer}
.oa-check input{inline-size:20px;block-size:20px;margin:0;flex:none;accent-color:var(--oa-accent)}

/* states */
.oa-empty{display:grid;justify-items:center;gap:8px;padding:var(--oa-7) var(--oa-4);text-align:center;color:var(--oa-muted);border:1px dashed var(--oa-control);border-radius:var(--oa-radius)}
.oa-empty>.oa-icon{inline-size:28px;block-size:28px}
.oa-empty h3{color:var(--oa-text);font-size:var(--oa-size-m);font-weight:650}
.oa-empty p{max-inline-size:46ch}
.oa-empty .oa-btn{margin-block-start:8px}
.oa-note{padding:10px 14px;border-radius:var(--oa-radius-s);background:color-mix(in srgb,var(--oa-danger) 9%,var(--oa-surface));color:var(--oa-danger);font-size:14px}
.oa-problem{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;padding:10px 14px;border:1px solid color-mix(in srgb,var(--oa-danger) 45%,var(--oa-line));border-radius:var(--oa-radius);background:color-mix(in srgb,var(--oa-danger) 7%,var(--oa-surface))}
.oa-problem>.oa-icon{color:var(--oa-danger)}
.oa-problem>div{flex:1 1 200px;min-inline-size:0}
.oa-problem strong{display:block;font-size:14px}
.oa-problem p{font-size:var(--oa-size-s)}
.oa-skeleton{display:block;border-radius:var(--oa-radius-s);background:var(--oa-line);animation:oa-breathe 1.6s ease-in-out infinite}
@keyframes oa-breathe{50%{opacity:.5}}
.oa-toasts{position:fixed;z-index:20;inset-block-end:16px;inset-inline:16px;inset-block-start:auto;display:grid;justify-items:center;gap:8px;pointer-events:none;inline-size:auto;background:none;border:0;margin:0;padding:0;overflow:visible;color:inherit}
.oa-toast{display:flex;align-items:center;gap:8px;max-inline-size:min(100%,460px);padding:6px 8px 6px 16px;padding-inline:16px 8px;min-block-size:48px;border-radius:var(--oa-radius);background:var(--oa-text);color:var(--oa-bg);box-shadow:var(--oa-shadow-2);pointer-events:auto;font-size:14px;animation:oa-rise .18s ease-out}
.oa-toast .oa-btn{background:transparent;border-color:transparent;color:inherit;text-decoration:underline;text-underline-offset:3px}
.oa-toast .oa-btn:focus-visible{outline-color:currentColor}
@keyframes oa-rise{from{translate:0 12px;opacity:0}}
.oa-modal{inline-size:min(560px,calc(100% - 32px));max-block-size:min(86vh,820px);padding:0;border:1px solid var(--oa-line);border-radius:var(--oa-radius-l);background:var(--oa-raised);color:var(--oa-text);box-shadow:var(--oa-shadow-2)}
.oa-modal[open]{display:flex;flex-direction:column;animation:oa-rise .18s ease-out}
.oa-modal::backdrop{background:#0b0a12a6}
.oa-modal.side{block-size:100dvh;max-block-size:none;inline-size:min(440px,100%);max-inline-size:none;margin-block:0;margin-inline:auto 0;border-block:0;border-inline-end:0;border-radius:0}
.oa-modal-head{display:flex;align-items:center;gap:12px;padding:12px 12px 12px 20px;padding-inline:20px 12px;border-block-end:1px solid var(--oa-line)}
.oa-modal-head h2{flex:1;min-inline-size:0;font-size:var(--oa-size-m);font-weight:700;line-height:1.35}
.oa-modal-body{flex:1;overflow:auto;padding:var(--oa-4) 20px;display:grid;grid-template-columns:minmax(0,1fr);gap:var(--oa-4);align-content:start}
.oa-modal-foot{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;padding:12px 20px;border-block-start:1px solid var(--oa-line)}
@media (max-width:520px){.oa-card.row .oa-thumb{inline-size:104px}.oa-bar>h1{inline-size:100%}.oa-item{flex-wrap:wrap}.oa-item-body{flex-basis:calc(100% - 130px)}.oa-toolbar .oa-search{flex-basis:100%;max-inline-size:none}.oa-toolbar .oa-end{margin-inline-start:0}}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
@media (forced-colors:active){.oa-chip[aria-pressed="true"],.oa-tab[aria-selected="true"]{outline:2px solid Highlight}}
`;
