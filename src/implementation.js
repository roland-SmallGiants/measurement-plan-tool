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

export const attrName = param => ATTR_PREFIX + String(param).replace(/_/g, '-');

const escAttr = s => String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** Example HTML for the data-attribute option. */
export function attributeSnippet(name, params) {
  const attrs = [`${ATTR_EVENT}="${escAttr(name || 'object_action')}"`]
    .concat((params || []).filter(p => p.name).map(p => `${attrName(p.name)}="${escAttr(p.value_example || '…')}"`));
  return `<a href="…"\n   ${attrs.join('\n   ')}>\n  …\n</a>`;
}

/** Example code for the dataLayer option. */
export function dataLayerSnippet(name, params) {
  const obj = { event: name || 'object_action' };
  for (const p of params || []) if (p.name) obj[p.name] = p.value_example || '…';
  return 'window.dataLayer = window.dataLayer || [];\ndataLayer.push(' + JSON.stringify(obj, null, 2) + ');';
}

// One Custom HTML tag in GTM (trigger: All Pages / DOM Ready) that turns every click on an element
// with data-track-event into a dataLayer event. Parameter attributes become parameters:
// data-track-cta-text="Apply" -> cta_text: "Apply".
export const GTM_LISTENER = `<script>
(function () {
  document.addEventListener('click', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[${ATTR_EVENT}]') : null;
    if (!el) return;
    var data = { event: el.getAttribute('${ATTR_EVENT}') };
    for (var i = 0; i < el.attributes.length; i++) {
      var a = el.attributes[i];
      if (a.name.indexOf('${ATTR_PREFIX}') === 0 && a.name !== '${ATTR_EVENT}') {
        data[a.name.slice(${ATTR_PREFIX.length}).replace(/-/g, '_')] = a.value;
      }
    }
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push(data);
  }, true);
})();
</script>`;
