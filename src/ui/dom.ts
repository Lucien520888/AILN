/** Minimal DOM helper — keeps the page code readable without JSX/template strings. */

export interface ElProps {
  class?: string;
  text?: string;
  html?: string;
  title?: string;
  type?: string;
  value?: string;
  placeholder?: string;
  disabled?: boolean;
  style?: string;
  dataset?: Record<string, string>;
  onclick?: (ev: MouseEvent) => void;
  onchange?: (ev: Event) => void;
  oninput?: (ev: Event) => void;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: ElProps = {},
  children: Array<Node | string | null | undefined> = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.class) node.className = props.class;
  if (props.text != null) node.textContent = props.text;
  if (props.html != null) node.innerHTML = props.html;
  if (props.title) node.title = props.title;
  if (props.style) node.setAttribute('style', props.style);
  if (props.dataset) for (const [k, v] of Object.entries(props.dataset)) node.dataset[k] = v;
  if (props.disabled != null && 'disabled' in node) (node as any).disabled = props.disabled;
  if (props.type && 'type' in node) (node as any).type = props.type;
  if (props.value != null && 'value' in node) (node as any).value = props.value;
  if (props.placeholder && 'placeholder' in node) (node as any).placeholder = props.placeholder;
  if (props.onclick) node.addEventListener('click', props.onclick as EventListener);
  if (props.onchange) node.addEventListener('change', props.onchange);
  if (props.oninput) node.addEventListener('input', props.oninput);
  for (const child of children) {
    if (child == null) continue;
    node.append(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

export function clear(node: HTMLElement): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}

export function option(value: string, label: string, selected = false): HTMLOptionElement {
  const o = document.createElement('option');
  o.value = value;
  o.textContent = label;
  o.selected = selected;
  return o;
}

/** Small inline toast inside the panel footer. */
export function flash(host: HTMLElement, message: string, ms = 2400): void {
  const box = el('div', { class: 'ailn-toast', text: message });
  host.appendChild(box);
  setTimeout(() => box.remove(), ms);
}
