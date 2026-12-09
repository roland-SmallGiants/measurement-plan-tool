// How an event gets implemented on the site. Pure functions, served to the browser too (/implementation.js).
//
// Two options for developers:
//   data_attribute: attributes on the clicked element; one GTM listener turns them into dataLayer events.
//   datalayer:      the site calls dataLayer.push() itself.
// Both arrive in GTM as the same dataLayer event, so the GA4 tags are identical either way.

export const METHODS = {
  data_attribute: 'Data attribute on the element',
  datalayer: 'dataLayer push',
  dev_choice: "Developer's choice"
};

export const ATTR_EVENT = 'data-track-event';
export const ATTR_PREFIX = 'data-track-';

// Click events default to data attributes; everything else (page loads, form results) to dataLayer.
export function defaultMethod(action) {
  return action === 'click' ? 'data_attribute' : 'datalayer';
}

export function methodOf(event) {
  return event.implementation || defaultMethod(event.action);
}

// Values taken from the page instead of a fixed value. With data attributes developers can put these
// literally in the attribute; the GTM listener fills them in at click time.
export const DYNAMIC = {
  '{{click_text}}': 'text of the clicked element',
  '{{click_url}}': 'link (href) of the clicked element',
  '{{page_path}}': 'path of the current page'
};
export const isDynamic = v => Object.prototype.hasOwnProperty.call(DYNAMIC, String(v || '').trim());

export const attrName = param => ATTR_PREFIX + String(param).replace(/_/g, '-');

const escAttr = s => String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** The attributes for the data-attribute option, one per line. */
export function attributeSnippet(name, params) {
  return [`${ATTR_EVENT}="${escAttr(name || 'object_action')}"`]
    .concat((params || []).filter(p => p.name).map(p => `${attrName(p.name)}="${escAttr((p.value_example || '').trim() || '…')}"`))
    .join('\n');
}

/** The same fields as a dataLayer push. Values from the page become a comment telling developers what to fill in. */
export function dataLayerSnippet(name, params) {
  const lines = [`  event: ${JSON.stringify(name || 'object_action')}`];
  for (const p of (params || []).filter(x => x.name)) {
    const v = (p.value_example || '').trim();
    lines.push(isDynamic(v) ? `  ${p.name}: ${JSON.stringify(v)} /* ${DYNAMIC[v]} */` : `  ${p.name}: ${JSON.stringify(v || '…')}`);
  }
  return 'window.dataLayer = window.dataLayer || [];\ndataLayer.push({\n' + lines.join(',\n') + '\n});';
}

// One Custom HTML tag in GTM (trigger: All Pages / DOM Ready) that turns every click on an element
// with data-track-event into a dataLayer event. Parameter attributes become parameters:
// data-track-cta-text="Apply" -> cta_text: "Apply"; {{click_text}}, {{click_url}} and {{page_path}} are filled in.
export const GTM_LISTENER = `<script>
(function () {
  document.addEventListener('click', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[${ATTR_EVENT}]') : null;
    if (!el) return;
    var data = { event: el.getAttribute('${ATTR_EVENT}') };
    for (var i = 0; i < el.attributes.length; i++) {
      var a = el.attributes[i];
      if (a.name.indexOf('${ATTR_PREFIX}') === 0 && a.name !== '${ATTR_EVENT}') {
        var v = a.value;
        if (v === '{{click_text}}') v = (el.innerText || el.value || '').replace(/\\s+/g, ' ').trim().slice(0, 100);
        else if (v === '{{click_url}}') v = el.href || el.getAttribute('href') || '';
        else if (v === '{{page_path}}') v = location.pathname;
        data[a.name.slice(${ATTR_PREFIX.length}).replace(/-/g, '_')] = v;
      }
    }
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push(data);
  }, true);
})();
</script>`;
