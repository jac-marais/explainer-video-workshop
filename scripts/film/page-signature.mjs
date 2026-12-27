// Hashes everything a frame's DOM can paint, so equal frames need one capture. A frame it cannot see into has no signature.
// Runs inside the page after loading; seek-browser.mjs calls window.__frameSignature() after each seek.
export function installFrameSignature() {
  const root = document.querySelector('[data-composition-id]');
  const NOT_PAINTED = new Set(['SCRIPT', 'TEMPLATE', 'NOSCRIPT', 'STYLE', 'LINK', 'META', 'TITLE', 'HEAD']);
  const PIXELS_OUTSIDE_MARKUP = new Set(['CANVAS', 'VIDEO', 'IFRAME', 'OBJECT', 'EMBED', 'MARQUEE', 'animate', 'animateTransform', 'animateMotion', 'set']);
  const SVG_RESOURCES = 'filter,clipPath,mask,linearGradient,radialGradient,pattern,symbol,marker,defs';
  const MOVING_IMAGE = /\.(gif|apng)([?#]|$)|^data:image\/(gif|apng)/i;

  let stylesReadable = true;
  const selectors = [];
  const ruleText = rules => [...rules].map(rule => {
    if (rule.selectorText) selectors.push(rule.selectorText);
    return rule.cssText + (rule.styleSheet ? sheetText(rule.styleSheet) : '') + (rule.cssRules ? ruleText(rule.cssRules) : '');
  }).join('\n');
  const sheetText = sheet => {
    try {
      return ruleText(sheet.cssRules);
    } catch {
      stylesReadable = false;
      return '';
    }
  };
  const styleRules = () => [...document.styleSheets, ...document.adoptedStyleSheets].map(sheetText).join('\n');
  const styles = styleRules();
  // These selectors let a hidden element change how a visible one looks.
  const hiddenElementsMatter = !stylesReadable || selectors.some(selector => /[+~]|:has\(|:(nth|first|last|only)-|:empty/.test(selector));
  const durationMatters = !stylesReadable || styles.includes('data-duration');

  const openingTag = (element, skip) => {
    let tag = `<${element.tagName}`;
    for (const { name, value } of element.attributes) {
      if (name === skip || (name === 'data-duration' && element === root && !durationMatters)) continue;
      tag += ` ${name}="${value}"`;
    }
    return `${tag}>`;
  };
  const skeleton = element => openingTag(element, 'style') + [...element.children].map(skeleton).join('') + '</>';

  const hiddenMarkup = (element, style) => {
    if (element.matches(SVG_RESOURCES) || element.querySelector(SVG_RESOURCES)) return element.outerHTML;
    const skeletonIfNeeded = hiddenElementsMatter ? skeleton(element) : '';
    // A hidden box in the normal flow still pushes its neighbours; its position is left over from the last seek.
    const takesSpace = style.display !== 'none' && !['absolute', 'fixed'].includes(style.position) && !element.ownerSVGElement;
    return skeletonIfNeeded + (takesSpace ? `<hidden ${element.offsetWidth} ${element.offsetHeight}>` : '');
  };

  const paintedMarkup = element => {
    if (NOT_PAINTED.has(element.tagName)) return '';
    const style = getComputedStyle(element);
    const insideSvgText = element.ownerSVGElement && element.closest('text');
    const invisible = style.display === 'none' || (style.opacity === '0' && style.display !== 'contents')
      || (style.visibility !== 'visible' && ![...element.querySelectorAll('*')].some(child => getComputedStyle(child).visibility === 'visible'));
    if (invisible && !insideSvgText) return hiddenMarkup(element, style);
    if (PIXELS_OUTSIDE_MARKUP.has(element.tagName) || element.shadowRoot || element.localName.includes('-')
        || (element.currentSrc && MOVING_IMAGE.test(element.currentSrc))) throw new DOMException('', 'OpaqueContentError');
    let markup = openingTag(element);
    if (element.scrollTop || element.scrollLeft) markup += `<scroll ${element.scrollLeft} ${element.scrollTop}>`;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName)) markup += `<value ${element.value} ${element.checked}>`;
    for (const node of element.childNodes) {
      if (node.nodeType === Node.ELEMENT_NODE) markup += paintedMarkup(node);
      else if (node.nodeType === Node.TEXT_NODE) markup += node.data;
    }
    return `${markup}</>`;
  };

  const digest = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))]
    .map(byte => byte.toString(16).padStart(2, '0')).join('');

  window.__frameSignature = async () => {
    if (document.getAnimations().length) return null;
    try {
      const sheets = [...document.querySelectorAll('style, link')].map(element => element.outerHTML + element.disabled).join('');
      return await digest(sheets + styleRules() + openingTag(document.documentElement) + paintedMarkup(document.body));
    } catch (error) {
      if (error.name === 'OpaqueContentError') return null;
      throw error;
    }
  };
}
