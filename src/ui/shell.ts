/** Panel shell — one overlay, a header with a back button, and a page router. */
import { el, clear } from './dom.js';

export interface PageContext {
  host: HTMLElement;
  shell: Shell;
  params: Record<string, any>;
}

type PageBuilder = (ctx: PageContext) => void | Promise<void>;

export class Shell {
  private root: HTMLElement | null = null;
  private titleEl: HTMLElement | null = null;
  private bodyEl: HTMLElement | null = null;
  private backBtn: HTMLElement | null = null;
  private pages = new Map<string, PageBuilder>();
  private stack: Array<{ name: string; params: Record<string, any> }> = [];
  private current = '';
  private leaveHooks = new Set<() => void>();

  /** Register a cleanup callback fired when this page is left or the panel closes. */
  onLeave(fn: () => void): () => void {
    this.leaveHooks.add(fn);
    return () => { this.leaveHooks.delete(fn); };
  }

  private fireLeave(): void {
    for (const fn of this.leaveHooks) {
      try { fn(); } catch { /* page cleanup must never block navigation */ }
    }
    this.leaveHooks.clear();
  }

  register(name: string, builder: PageBuilder): void {
    this.pages.set(name, builder);
  }

  mount(): void {
    if (this.root) return;

    const title = el('div', { class: 'ailn-title', text: 'AI 恋爱 NPC' });
    const back = el('button', { class: 'ailn-back', text: '‹ 返回', title: '返回上一页' });
    back.addEventListener('click', () => this.pop());
    const close = el('button', { class: 'ailn-close', text: '×', title: '关闭' });
    close.addEventListener('click', () => this.close());

    const header = el('div', { class: 'ailn-header' }, [back, title, close]);
    const body = el('div', { class: 'ailn-body' });

    const root = el('div', { class: 'ailn-root' }, [header, body]);
    root.style.display = 'none';
    document.body.appendChild(root);

    this.root = root;
    this.titleEl = title;
    this.bodyEl = body;
    this.backBtn = back;
  }

  isOpen(): boolean { return !!this.root && this.root.style.display !== 'none'; }

  open(name: string, params: Record<string, any> = {}): void {
    this.mount();
    if (!this.pages.has(name)) {
      console.warn(`[AILN] unknown page ${name}`);
      return;
    }
    if (this.root!.style.display === 'none') this.stack = [];
    this.stack.push({ name, params });
    void this.render();
  }

  /** Replace the current page without growing the stack (used by list refresh). */
  reload(): void {
    void this.render();
  }

  /** Swap the current page in place — used after a save so the stack doesn't grow. */
  replace(name: string, params: Record<string, any> = {}): void {
    this.mount();
    if (!this.pages.has(name)) return;
    if (!this.stack.length) { this.open(name, params); return; }
    this.stack[this.stack.length - 1] = { name, params };
    void this.render();
  }

  private pop(): void {
    if (this.stack.length <= 1) { this.close(); return; }
    this.stack.pop();
    void this.render();
  }

  close(): void {
    this.fireLeave();
    this.stack = [];
    if (this.root) this.root.style.display = 'none';
  }

  private async render(): Promise<void> {
    const frame = this.stack[this.stack.length - 1];
    if (!frame || !this.bodyEl) return;
    // Switching pages counts as leaving the previous one (pending SMS etc.).
    if (this.current) this.fireLeave();
    this.current = frame.name;
    if (this.root) this.root.style.display = 'flex';
    if (this.backBtn) {
      // Single exit control: the top-right ×. The back arrow is never shown,
      // on any page, so users cannot end up with two navigation controls.
      this.backBtn.style.display = 'none';
      this.backBtn.textContent = '‹ 返回';
    }
    clear(this.bodyEl);
    const builder = this.pages.get(frame.name);
    if (!builder) return;
    try {
      await builder({ host: this.bodyEl, shell: this, params: frame.params });
    } catch (e) {
      console.error('[AILN] page render failed', e);
      this.bodyEl.textContent = `页面渲染出错：${String((e as Error)?.message ?? e)}`;
    }
  }

  setTitle(text: string): void {
    if (this.titleEl) this.titleEl.textContent = text;
  }

  /** Hide the back button on pages that should only offer close (e.g. 设置). */
  setBackVisible(visible: boolean): void {
    if (this.backBtn) this.backBtn.style.display = visible ? '' : 'none';
  }

  getBody(): HTMLElement | null { return this.bodyEl; }
  getCurrentPage(): string { return this.current; }
}

export const shell = new Shell();
