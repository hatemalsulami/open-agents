// Applies the person's boosts to the site they are on. A boost is plain CSS,
// prepared by the extension (see src/apps/boosts.ts); this script only puts
// the stylesheets that belong to this site on the page, and keeps them in
// step when a boost is changed or switched off.

(function () {
  const hostname = location.hostname;
  if (!hostname) return;
  const KEY = 'boosts.active';
  const STYLE_ID = 'openagent-boosts';

  const applies = (site) => hostname === site || hostname.endsWith('.' + site);

  function apply(active) {
    const css = (Array.isArray(active) ? active : [])
      .filter((boost) => boost && typeof boost.css === 'string' && applies(String(boost.site)))
      .map((boost) => '/* ' + boost.id + ' */\n' + boost.css)
      .join('\n');
    let style = document.getElementById(STYLE_ID);
    if (!css) {
      if (style) style.remove();
      return;
    }
    if (!style) {
      style = document.createElement('style');
      style.id = STYLE_ID;
      (document.head || document.documentElement).appendChild(style);
    }
    style.textContent = css;
  }

  chrome.storage.local.get([KEY]).then((data) => apply(data[KEY]));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[KEY]) apply(changes[KEY].newValue);
  });
})();
