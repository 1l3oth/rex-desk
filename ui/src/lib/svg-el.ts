// An SVG element built with DOM calls, for effects drawn outside React (a flying pin, a filter): no markup strings.
export function svgEl(tag: string, attrs: Record<string, string | number> = {}, children: SVGElement[] = []) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
  node.append(...children);
  return node;
}
