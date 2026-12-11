// Небольшой XML-разборщик для чтения книг .xlsx одинаково в браузере и Node
// (в v8.12 — DOMParser + getElementsByTagNameNS('*', tag)). Поддерживает пространства имён,
// сущности, CDATA, комментарии и инструкции обработки. Ошибки — как parseXML() v8.12.
export const XML_ERROR = 'Повреждена XML-структура книги';

function fail(): never {
  throw new Error(XML_ERROR);
}
const named: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decode(text: string) {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);?/g, (whole, body: string) => {
    if (!whole.endsWith(';')) fail();
    if (body[0] === '#') {
      const code = body[1] === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code > 0x10ffff) fail();
      return String.fromCodePoint(code);
    }
    if (!(body in named)) fail();
    return named[body];
  });
}

const nameRe = /^[A-Za-z_][\w.-]*(?::[A-Za-z_][\w.-]*)?$/;

type XmlNode = XmlElement | string;

class XmlElement {
  prefix: string;
  localName: string;
  qname: string;
  attrs: Record<string, string>;
  parent: XmlElement | null;
  children: XmlNode[];
  ns: Map<string, string>;
  constructor(qname: string, attrs: Record<string, string>, parent: XmlElement | null) {
    const at = qname.indexOf(':');
    this.prefix = at < 0 ? '' : qname.slice(0, at);
    this.localName = at < 0 ? qname : qname.slice(at + 1);
    this.qname = qname;
    this.attrs = attrs;
    this.parent = parent;
    this.children = [];
    this.ns = new Map(parent ? parent.ns : [['xml', 'http://www.w3.org/XML/1998/namespace']]);
    for (const [key, value] of Object.entries(attrs)) {
      if (key === 'xmlns') this.ns.set('', value);
      else if (key.startsWith('xmlns:')) this.ns.set(key.slice(6), value);
    }
    if (this.prefix && !this.ns.has(this.prefix)) fail();
  }
  getAttribute(name: string) {
    return Object.hasOwn(this.attrs, name) ? this.attrs[name] : null;
  }
  getAttributeNS(namespace: string, local: string) {
    for (const [key, value] of Object.entries(this.attrs)) {
      const at = key.indexOf(':');
      if (at < 0 || key.startsWith('xmlns')) continue;
      if (key.slice(at + 1) === local && this.ns.get(key.slice(0, at)) === namespace) return value;
    }
    return null;
  }
  get elements(): XmlElement[] {
    return this.children.filter((child) => child instanceof XmlElement);
  }
  get textContent(): string {
    return this.children
      .map((child) => (typeof child === 'string' ? child : child.textContent))
      .join('');
  }
}

// Все потомки с локальным именем tag в порядке документа (getElementsByTagNameNS('*', tag)).
export function xmlElements(node: { elements: XmlElement[] }, tag: string) {
  const out: XmlElement[] = [];
  const walk = (element: { elements: XmlElement[] }) => {
    for (const child of element.elements) {
      if (child.localName === tag) out.push(child);
      walk(child);
    }
  };
  walk(node);
  return out;
}

export function parseXML(text: string | null | undefined) {
  const source = String(text || '');
  const root: { children: XmlNode[] } = { children: [] };
  const document = {
    children: root.children,
    get elements(): XmlElement[] {
      return root.children.filter((child) => child instanceof XmlElement);
    },
  };
  let current = null as XmlElement | null;
  let i = 0;
  const add = (node: XmlNode) => (current ? current.children : root.children).push(node);
  while (i < source.length) {
    const lt = source.indexOf('<', i);
    const chunk = source.slice(i, lt < 0 ? source.length : lt);
    if (chunk) {
      if (!current) {
        if (chunk.trim()) fail();
      } else {
        if (chunk.includes(']]>')) fail();
        add(decode(chunk));
      }
    }
    if (lt < 0) break;
    if (source.startsWith('<?', lt)) {
      const end = source.indexOf('?>', lt + 2);
      if (end < 0) fail();
      i = end + 2;
    } else if (source.startsWith('<!--', lt)) {
      const end = source.indexOf('-->', lt + 4);
      if (end < 0) fail();
      i = end + 3;
    } else if (source.startsWith('<![CDATA[', lt)) {
      const end = source.indexOf(']]>', lt + 9);
      if (end < 0 || !current) fail();
      add(source.slice(lt + 9, end));
      i = end + 3;
    } else if (source.startsWith('<!', lt)) {
      if (current) fail();
      const end = source.indexOf('>', lt + 2);
      if (end < 0) fail();
      i = end + 1;
    } else if (source[lt + 1] === '/') {
      const end = source.indexOf('>', lt);
      if (end < 0 || !current) fail();
      if (source.slice(lt + 2, end).trim() !== current.qname) fail();
      current = current.parent;
      i = end + 1;
    } else {
      const tagRe = /<([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/y;
      tagRe.lastIndex = lt;
      const match = tagRe.exec(source);
      if (!match || !nameRe.test(match[1])) fail();
      if (!current && document.elements.length) fail();
      const attrs: Record<string, string> = {};
      for (const [, key, , dq, sq] of match[2].matchAll(/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
        if (!nameRe.test(key) || Object.hasOwn(attrs, key)) fail();
        const value = dq ?? sq;
        if (value.includes('<')) fail();
        attrs[key] = decode(value);
      }
      const element = new XmlElement(match[1], attrs, current);
      add(element);
      if (!match[3]) current = element;
      i = tagRe.lastIndex;
    }
  }
  if (current || !document.elements.length) fail();
  return document;
}
