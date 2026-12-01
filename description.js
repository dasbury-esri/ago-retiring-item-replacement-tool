/** Parse inert publisher HTML; rebuild text and HTTP(S) links without active content or styling. */
export function publisherContent(html, baseUrl) {
  const template = document.createElement('template');
  template.innerHTML = html;
  const content = document.createElement('div');
  const allowed = new Set(['P', 'DIV', 'BR', 'UL', 'OL', 'LI', 'STRONG', 'B', 'EM', 'I', 'SPAN', 'CODE', 'BLOCKQUOTE']);
  const excluded = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH', 'TEMPLATE', 'NOSCRIPT']);
  const copy = (source, target) => {
    if (source.nodeType === 3) {
      target.append(document.createTextNode(source.textContent));
      return;
    }
    if (source.nodeType !== 1 || source.namespaceURI !== 'http://www.w3.org/1999/xhtml' || excluded.has(source.tagName)) return;
    let child = target;
    if (source.tagName === 'A') {
      const href = source.getAttribute('href');
      const url = href && URL.canParse(href, baseUrl) ? new URL(href, baseUrl) : null;
      child = document.createElement('span');
      if (url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) {
        child = document.createElement('a');
        child.href = url.href;
        child.title = url.href;
        child.target = '_blank';
        child.rel = 'noopener noreferrer';
      } else {
        child.title = 'Unsupported publisher link omitted';
      }
      target.append(child);
    } else if (allowed.has(source.tagName)) {
      child = document.createElement(source.tagName.toLowerCase());
      target.append(child);
    }
    for (const node of source.childNodes) copy(node, child);
  };
  for (const node of template.content.childNodes) copy(node, content);
  return content;
}

export function publisherText(html, baseUrl) {
  const content = publisherContent(html, baseUrl);
  for (const link of content.querySelectorAll('a')) link.append(` (${link.href})`);
  for (const block of content.querySelectorAll('p,div,li,br')) block.append('\n');
  return content.textContent.replace(/[ \t]+/g, ' ').replace(/\n\s*\n/g, '\n').trim();
}
