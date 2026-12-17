import assert from "node:assert/strict";
import test from "node:test";
import { hasOpenModal, modalDialog } from "../../src/lib/modalDialog.ts";

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

class FakeEventTarget {
  private listeners = new Map<string, Array<{ fn: EventListenerOrEventListenerObject; capture: boolean }>>();

  addEventListener(type: string, fn: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) {
    if (!fn) return;
    const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
    const list = this.listeners.get(type) ?? [];
    if (!list.some((item) => item.fn === fn && item.capture === capture)) {
      list.push({ fn, capture });
      this.listeners.set(type, list);
    }
  }

  removeEventListener(type: string, fn: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions) {
    if (!fn) return;
    const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
    const list = this.listeners.get(type);
    if (!list) return;
    this.listeners.set(type, list.filter((item) => !(item.fn === fn && item.capture === capture)));
  }

  dispatch(event: FakeEvent, capturePhase: boolean) {
    const list = [...(this.listeners.get(event.type) ?? [])];
    for (const item of list) {
      if (item.capture !== capturePhase) continue;
      if (event._stoppedImmediate) break;
      if (typeof item.fn === "function") item.fn.call(this, event as unknown as Event);
      else item.fn.handleEvent(event as unknown as Event);
    }
  }
}

class FakeEvent {
  type: string;
  bubbles: boolean;
  cancelable: boolean;
  defaultPrevented = false;
  target: FakeElement | null = null;
  currentTarget: unknown = null;
  _stopped = false;
  _stoppedImmediate = false;

  constructor(type: string, init: { bubbles?: boolean; cancelable?: boolean } = {}) {
    this.type = type;
    this.bubbles = init.bubbles ?? true;
    this.cancelable = init.cancelable ?? true;
  }

  preventDefault() {
    if (this.cancelable) this.defaultPrevented = true;
  }

  stopPropagation() {
    this._stopped = true;
  }

  stopImmediatePropagation() {
    this._stopped = true;
    this._stoppedImmediate = true;
  }
}

class FakeKeyboardEvent extends FakeEvent {
  key: string;
  shiftKey: boolean;

  constructor(type: string, init: { key: string; shiftKey?: boolean; bubbles?: boolean; cancelable?: boolean }) {
    super(type, init);
    this.key = init.key;
    this.shiftKey = init.shiftKey ?? false;
  }
}

class FakePointerEvent extends FakeEvent {
  clientX: number;
  clientY: number;
  button: number;
  pointerId: number;
  pointerType: string;

  constructor(
    type: string,
    init: { clientX?: number; clientY?: number; button?: number; pointerId?: number; pointerType?: string } = {},
  ) {
    super(type, { bubbles: true, cancelable: true });
    this.clientX = init.clientX ?? 0;
    this.clientY = init.clientY ?? 0;
    this.button = init.button ?? 0;
    this.pointerId = init.pointerId ?? 1;
    this.pointerType = init.pointerType ?? "mouse";
  }
}

class FakeClassList {
  private set = new Set<string>();
  add(...tokens: string[]) {
    for (const token of tokens) this.set.add(token);
  }
  remove(...tokens: string[]) {
    for (const token of tokens) this.set.delete(token);
  }
  contains(token: string) {
    return this.set.has(token);
  }
}

class FakeElement extends FakeEventTarget {
  tagName: string;
  attributes = new Map<string, string>();
  classList = new FakeClassList();
  children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  disabled = false;
  inert = false;
  type = "";
  name = "";
  checked = false;
  open = false;
  modal = false;
  focusCalls: Array<FocusOptions | undefined> = [];
  rect: Rect = { left: 100, top: 80, right: 500, bottom: 480, width: 400, height: 400 };
  private doc: FakeDocument;

  constructor(doc: FakeDocument, tagName: string) {
    super();
    this.doc = doc;
    this.tagName = tagName.toUpperCase();
  }

  get isConnected(): boolean {
    if (this === this.doc.documentElement || this === this.doc.body) return true;
    let cur: FakeElement | null = this.parentElement;
    while (cur) {
      if (cur === this.doc.documentElement || cur === this.doc.body) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  append(...nodes: FakeElement[]) {
    for (const node of nodes) {
      node.remove();
      node.parentElement = this;
      this.children.push(node);
    }
  }

  remove() {
    if (!this.parentElement) return;
    this.parentElement.children = this.parentElement.children.filter((child) => child !== this);
    this.parentElement = null;
  }

  contains(other: unknown): boolean {
    if (!(other instanceof FakeElement)) return false;
    let cur: FakeElement | null = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name.toLowerCase(), value);
    if (name.toLowerCase() === "open") this.open = true;
    if (name.toLowerCase() === "disabled") this.disabled = true;
    if (name.toLowerCase() === "inert") this.inert = true;
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name.toLowerCase()) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name.toLowerCase());
  }

  removeAttribute(name: string) {
    this.attributes.delete(name.toLowerCase());
    if (name.toLowerCase() === "open") this.open = false;
    if (name.toLowerCase() === "disabled") this.disabled = false;
    if (name.toLowerCase() === "inert") this.inert = false;
  }

  getBoundingClientRect(): Rect {
    return this.rect;
  }

  focus(options?: FocusOptions) {
    this.focusCalls.push(options);
    if (this.isConnected && !this.disabled && !this.closest("[inert]")) {
      this.doc.activeElement = this;
    }
  }

  matchesSingle(selector: string): boolean {
    const trimmed = selector.trim();
    if (trimmed === "dialog:modal") return this.tagName === "DIALOG" && this.open && this.modal;
    if (trimmed === "[role='dialog'][aria-modal='true']") {
      return this.getAttribute("role") === "dialog" && this.getAttribute("aria-modal") === "true";
    }
    if (trimmed === "[role='alertdialog'][aria-modal='true']") {
      return this.getAttribute("role") === "alertdialog" && this.getAttribute("aria-modal") === "true";
    }
    if (trimmed === "[inert]") return this.inert || this.hasAttribute("inert");
    if (trimmed === "[hidden]") return this.hasAttribute("hidden");
    if (trimmed === "a[href]" || trimmed === "area[href]") {
      return (this.tagName === "A" || this.tagName === "AREA") && this.hasAttribute("href");
    }
    if (trimmed === "button:not([disabled])") return this.tagName === "BUTTON" && !this.disabled && !this.hasAttribute("disabled");
    if (trimmed === "input:not([disabled]):not([type='hidden'])") {
      return this.tagName === "INPUT" && !this.disabled && !this.hasAttribute("disabled") && this.type !== "hidden";
    }
    if (trimmed === "select:not([disabled])") return this.tagName === "SELECT" && !this.disabled && !this.hasAttribute("disabled");
    if (trimmed === "textarea:not([disabled])") return this.tagName === "TEXTAREA" && !this.disabled && !this.hasAttribute("disabled");
    if (trimmed === "details > summary:first-of-type") {
      return this.tagName === "SUMMARY" && this.parentElement?.tagName === "DETAILS"
        && this.parentElement.children.find((c) => c.tagName === "SUMMARY") === this;
    }
    if (trimmed === "[contenteditable]:not([contenteditable='false'])") {
      return this.hasAttribute("contenteditable") && this.getAttribute("contenteditable") !== "false";
    }
    if (trimmed === "[tabindex]:not([tabindex='-1'])") {
      return this.hasAttribute("tabindex") && this.getAttribute("tabindex") !== "-1";
    }
    return false;
  }

  matches(selector: string): boolean {
    if (selector.includes(":modal") && this.doc.throwOnModalSelector) {
      throw new SyntaxError("Unsupported :modal pseudo-class");
    }
    return selector.split(",").some((part) => this.matchesSingle(part));
  }

  closest(selector: string): FakeElement | null {
    if (this.matches(selector)) return this;
    let cur: FakeElement | null = this.parentElement;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector: string): FakeElement[] {
    if (selector.includes(":modal") && this.doc.throwOnModalSelector) {
      throw new SyntaxError("Unsupported :modal pseudo-class");
    }
    const results: FakeElement[] = [];
    const visit = (el: FakeElement) => {
      for (const child of el.children) {
        if (child.matches(selector)) results.push(child);
        visit(child);
      }
    };
    visit(this);
    return results;
  }

  dispatchEvent(event: FakeEvent): boolean {
    event.target = this;
    const path: Array<FakeEventTarget> = [this.doc.window, this.doc];
    const ancestors: FakeElement[] = [];
    let cur: FakeElement | null = this.parentElement;
    while (cur) {
      ancestors.unshift(cur);
      cur = cur.parentElement;
    }
    ancestors.push(this);
    path.push(...ancestors);

    for (let i = 0; i < path.length - 1 && !event._stopped; i += 1) {
      event.currentTarget = path[i];
      path[i].dispatch(event, true);
    }
    if (!event._stopped) {
      event.currentTarget = this;
      this.dispatch(event, true);
      this.dispatch(event, false);
    }
    if (event.bubbles) {
      for (let i = path.length - 2; i >= 0 && !event._stopped; i -= 1) {
        event.currentTarget = path[i];
        path[i].dispatch(event, false);
      }
    }
    return !event.defaultPrevented;
  }
}

class FakeDialogElement extends FakeElement {
  showModal?(): void;
  close(): void {
    this.open = false;
    this.modal = false;
    this.removeAttribute("open");
    if (this.contains(this.doc.activeElement)) {
      this.doc.activeElement = this.doc.body;
    }
  }

  constructor(doc: FakeDocument, native: boolean) {
    super(doc, "DIALOG");
    if (native) {
      this.showModal = () => {
        this.open = true;
        this.modal = true;
        this.setAttribute("open", "");
      };
    }
  }
}

class FakeDocument extends FakeEventTarget {
  window: FakeWindow;
  documentElement: FakeElement;
  body: FakeElement;
  activeElement: FakeElement | null;
  throwOnModalSelector = false;

  constructor(window: FakeWindow) {
    super();
    this.window = window;
    this.documentElement = new FakeElement(this, "HTML");
    this.body = new FakeElement(this, "BODY");
    this.documentElement.append(this.body);
    this.activeElement = this.body;
  }

  createElement(tag: string): FakeElement {
    return new FakeElement(this, tag);
  }

  createDialog(native = true): FakeDialogElement {
    return new FakeDialogElement(this, native);
  }

  querySelector(selector: string): FakeElement | null {
    return this.documentElement.querySelector(selector);
  }

  querySelectorAll(selector: string): FakeElement[] {
    return this.documentElement.querySelectorAll(selector);
  }
}

class FakeWindow extends FakeEventTarget {
  dispatchEvent(event: FakeEvent): boolean {
    this.dispatch(event, true);
    if (!event._stopped) this.dispatch(event, false);
    return !event.defaultPrevented;
  }
}

function withDom(run: (env: { window: FakeWindow; document: FakeDocument }) => void) {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const originalElement = Object.getOwnPropertyDescriptor(globalThis, "Element");
  const originalNode = Object.getOwnPropertyDescriptor(globalThis, "Node");
  const originalHTMLElement = Object.getOwnPropertyDescriptor(globalThis, "HTMLElement");

  const window = new FakeWindow();
  const document = new FakeDocument(window);

  Object.defineProperty(globalThis, "window", { configurable: true, value: window });
  Object.defineProperty(globalThis, "document", { configurable: true, value: document });
  Object.defineProperty(globalThis, "Element", { configurable: true, value: FakeElement });
  Object.defineProperty(globalThis, "Node", { configurable: true, value: FakeElement });
  Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: FakeElement });

  try {
    run({ window, document });
  } finally {
    const restore = (key: string, desc: PropertyDescriptor | undefined) => {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete (globalThis as Record<string, unknown>)[key];
    };
    restore("window", originalWindow);
    restore("document", originalDocument);
    restore("Element", originalElement);
    restore("Node", originalNode);
    restore("HTMLElement", originalHTMLElement);
  }
}

test("hasOpenModal detects native modal dialogs, ARIA modals, and tolerates missing :modal selector", () => {
  withDom(({ document }) => {
    assert.equal(hasOpenModal(), false);

    const nativeDialog = document.createDialog(true);
    document.body.append(nativeDialog);
    assert.equal(hasOpenModal(), false);
    nativeDialog.showModal!();
    assert.equal(hasOpenModal(), true);
    nativeDialog.close();
    assert.equal(hasOpenModal(), false);

    const ariaModal = document.createElement("div");
    ariaModal.setAttribute("role", "alertdialog");
    ariaModal.setAttribute("aria-modal", "true");
    document.body.append(ariaModal);
    assert.equal(hasOpenModal(), true);

    document.throwOnModalSelector = true;
    assert.equal(hasOpenModal(), true);
    ariaModal.remove();
    assert.equal(hasOpenModal(), false);
  });
});

test("native showModal path opens without redundant ARIA attrs, keeps child focus, routes cancel/Escape, and restores opener", () => {
  withDom(({ window, document }) => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();

    const dialog = document.createDialog(true);
    const closeBtn = document.createElement("button");
    dialog.append(closeBtn);
    document.body.append(dialog);

    let closed = 0;
    let backgroundEscapes = 0;
    const bgHandler = (e: Event) => {
      if ((e as KeyboardEvent).key === "Escape") backgroundEscapes += 1;
    };
    window.addEventListener("keydown", bgHandler);

    const action = modalDialog(dialog as unknown as HTMLDialogElement, { onClose: () => { closed += 1; } });

    assert.equal(dialog.open, true);
    assert.equal(dialog.modal, true);
    assert.equal(dialog.getAttribute("role"), null);
    assert.equal(dialog.getAttribute("aria-modal"), null);
    assert.equal(document.activeElement, dialog);
    assert.deepEqual(dialog.focusCalls.at(-1), { preventScroll: true });
    assert.equal(hasOpenModal(), true);

    // Native cancel event routes to onClose and prevents uncontrolled close
    const cancel = new FakeEvent("cancel", { bubbles: false, cancelable: true });
    dialog.dispatchEvent(cancel);
    assert.equal(cancel.defaultPrevented, true);
    assert.equal(closed, 1);

    // Capture-phase Escape calls onClose and stops background listeners
    const esc = new FakeKeyboardEvent("keydown", { key: "Escape" });
    closeBtn.dispatchEvent(esc);
    assert.equal(esc.defaultPrevented, true);
    assert.equal(closed, 2);
    assert.equal(backgroundEscapes, 0);

    action.destroy?.();
    window.removeEventListener("keydown", bgHandler);
    assert.equal(dialog.open, false);
    assert.equal(document.activeElement, opener);
    assert.deepEqual(opener.focusCalls.at(-1), { preventScroll: true });
    assert.equal(hasOpenModal(), false);
  });
});

test("native path does not stomp pre-existing focus inside the dialog", () => {
  withDom(({ document }) => {
    const dialog = document.createDialog(true);
    const input = document.createElement("input");
    dialog.append(input);
    document.body.append(dialog);
    input.focus();

    const action = modalDialog(dialog as unknown as HTMLDialogElement, { onClose: () => {} });
    assert.equal(document.activeElement, input);
    assert.equal(dialog.focusCalls.length, 0);
    action.destroy?.();
  });
});

test("fallback path sets ARIA attributes, traps Tab/Shift+Tab, handles Escape, and cleans up on destroy", () => {
  withDom(({ document }) => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();

    const dialog = document.createDialog(false);
    const first = document.createElement("button");
    const disabledBtn = document.createElement("button");
    disabledBtn.disabled = true;
    const inertGroup = document.createElement("div");
    inertGroup.setAttribute("inert", "");
    const inertBtn = document.createElement("button");
    inertGroup.append(inertBtn);
    const radio1 = document.createElement("input");
    radio1.type = "radio";
    radio1.name = "grp";
    const radio2 = document.createElement("input");
    radio2.type = "radio";
    radio2.name = "grp";
    radio2.checked = true;
    const last = document.createElement("a");
    last.setAttribute("href", "#x");
    dialog.append(first, disabledBtn, inertGroup, radio1, radio2, last);
    document.body.append(dialog);

    let closed = 0;
    const action = modalDialog(dialog as unknown as HTMLDialogElement, { onClose: () => { closed += 1; } });

    assert.equal(dialog.hasAttribute("open"), true);
    assert.equal(dialog.getAttribute("role"), "dialog");
    assert.equal(dialog.getAttribute("aria-modal"), "true");
    assert.equal(dialog.classList.contains("fallback-modal"), true);
    assert.equal(hasOpenModal(), true);
    assert.equal(document.activeElement, dialog);

    // Shift+Tab from dialog root wraps to last focusable descendant
    const shiftFromRoot = new FakeKeyboardEvent("keydown", { key: "Tab", shiftKey: true });
    dialog.dispatchEvent(shiftFromRoot);
    assert.equal(shiftFromRoot.defaultPrevented, true);
    assert.equal(document.activeElement, last);

    // Tab from last wraps to first
    const tabFromLast = new FakeKeyboardEvent("keydown", { key: "Tab" });
    last.dispatchEvent(tabFromLast);
    assert.equal(tabFromLast.defaultPrevented, true);
    assert.equal(document.activeElement, first);

    // Shift+Tab from first wraps back to last
    const shiftFromFirst = new FakeKeyboardEvent("keydown", { key: "Tab", shiftKey: true });
    first.dispatchEvent(shiftFromFirst);
    assert.equal(shiftFromFirst.defaultPrevented, true);
    assert.equal(document.activeElement, last);

    // Tab from intermediate element (radio2) is not hijacked
    radio2.focus();
    const tabMid = new FakeKeyboardEvent("keydown", { key: "Tab" });
    radio2.dispatchEvent(tabMid);
    assert.equal(tabMid.defaultPrevented, false);

    // Escape closes
    const esc = new FakeKeyboardEvent("keydown", { key: "Escape" });
    radio2.dispatchEvent(esc);
    assert.equal(closed, 1);

    action.destroy?.();
    assert.equal(dialog.hasAttribute("open"), false);
    assert.equal(dialog.getAttribute("role"), null);
    assert.equal(dialog.getAttribute("aria-modal"), null);
    assert.equal(dialog.classList.contains("fallback-modal"), false);
    assert.equal(document.activeElement, opener);
  });
});

test("stacking: Escape closes only topmost modal and returns focus to opener inside underlying modal", () => {
  withDom(({ document }) => {
    const outerOpener = document.createElement("button");
    document.body.append(outerOpener);
    outerOpener.focus();

    const m1 = document.createDialog(true);
    const m1Btn = document.createElement("button");
    m1.append(m1Btn);
    document.body.append(m1);

    let m1Closed = 0;
    const a1 = modalDialog(m1 as unknown as HTMLDialogElement, { onClose: () => { m1Closed += 1; } });
    m1Btn.focus();

    const m2 = document.createDialog(true);
    const m2Btn = document.createElement("button");
    m2.append(m2Btn);
    document.body.append(m2);

    let m2Closed = 0;
    const a2 = modalDialog(m2 as unknown as HTMLDialogElement, { onClose: () => { m2Closed += 1; } });

    const esc = new FakeKeyboardEvent("keydown", { key: "Escape" });
    m2Btn.dispatchEvent(esc);
    assert.equal(m2Closed, 1);
    assert.equal(m1Closed, 0);

    a2.destroy?.();
    assert.equal(document.activeElement, m1Btn);

    a1.destroy?.();
    assert.equal(document.activeElement, outerOpener);
  });
});

test("Settings -> About opener handoff works whether About mounts before or after Settings destroys", () => {
  // Case A: About mounts while Settings is still open, then Settings unmounts (e.g. outro / Svelte block order)
  withDom(({ document }) => {
    const gear = document.createElement("button");
    document.body.append(gear);
    gear.focus();

    const settings = document.createDialog(true);
    const aboutRow = document.createElement("button");
    settings.append(aboutRow);
    document.body.append(settings);
    const aSettings = modalDialog(settings as unknown as HTMLDialogElement, { onClose: () => {} });
    aboutRow.focus();

    const about = document.createDialog(true);
    document.body.append(about);
    const aAbout = modalDialog(about as unknown as HTMLDialogElement, { onClose: () => {} });

    // Settings unmounts while About is active
    aSettings.destroy?.();
    settings.remove();
    assert.equal(document.activeElement, about);

    // Closing About returns focus to the original Settings gear button
    aAbout.destroy?.();
    about.remove();
    assert.equal(document.activeElement, gear);
  });

  // Case B: Settings unmounts before About mounts
  withDom(({ document }) => {
    const gear = document.createElement("button");
    document.body.append(gear);
    gear.focus();

    const settings = document.createDialog(true);
    const aboutRow = document.createElement("button");
    settings.append(aboutRow);
    document.body.append(settings);
    const aSettings = modalDialog(settings as unknown as HTMLDialogElement, { onClose: () => {} });
    aboutRow.focus();

    aSettings.destroy?.();
    settings.remove();
    assert.equal(document.activeElement, gear);

    const about = document.createDialog(true);
    document.body.append(about);
    const aAbout = modalDialog(about as unknown as HTMLDialogElement, { onClose: () => {} });

    aAbout.destroy?.();
    about.remove();
    assert.equal(document.activeElement, gear);
  });
});

test("outside-pointer dismiss closes on outside down+up, preserves drag-out selection and padding clicks, and honors closeOnOutside", () => {
  withDom(({ document }) => {
    const dialog = document.createDialog(true);
    dialog.rect = { left: 100, top: 100, right: 500, bottom: 500, width: 400, height: 400 };
    const paragraph = document.createElement("p");
    dialog.append(paragraph);
    document.body.append(dialog);

    let closed = 0;
    const action = modalDialog(dialog as unknown as HTMLDialogElement, { onClose: () => { closed += 1; } });

    // 1. Click on dialog's own padding (target === dialog, inside rect) -> stays open
    dialog.dispatchEvent(new FakePointerEvent("pointerdown", { clientX: 120, clientY: 120, pointerId: 1 }));
    dialog.dispatchEvent(new FakePointerEvent("pointerup", { clientX: 120, clientY: 120, pointerId: 1 }));
    assert.equal(closed, 0);

    // 2. Drag-out text selection (down on child inside, up on backdrop outside) -> stays open
    paragraph.dispatchEvent(new FakePointerEvent("pointerdown", { clientX: 200, clientY: 200, pointerId: 2 }));
    dialog.dispatchEvent(new FakePointerEvent("pointerup", { clientX: 600, clientY: 200, pointerId: 2 }));
    assert.equal(closed, 0);

    // 3. Drag-in (down outside, up inside) -> stays open
    dialog.dispatchEvent(new FakePointerEvent("pointerdown", { clientX: 20, clientY: 20, pointerId: 3 }));
    paragraph.dispatchEvent(new FakePointerEvent("pointerup", { clientX: 200, clientY: 200, pointerId: 3 }));
    assert.equal(closed, 0);

    // 4. Outside pointercancel resets pending outside press
    dialog.dispatchEvent(new FakePointerEvent("pointerdown", { clientX: 20, clientY: 20, pointerId: 4 }));
    dialog.dispatchEvent(new FakePointerEvent("pointercancel", { clientX: 20, clientY: 20, pointerId: 4 }));
    dialog.dispatchEvent(new FakePointerEvent("pointerup", { clientX: 20, clientY: 20, pointerId: 4 }));
    assert.equal(closed, 0);

    // 5. Real outside tap (down outside + up outside) -> closes
    dialog.dispatchEvent(new FakePointerEvent("pointerdown", { clientX: 600, clientY: 200, pointerId: 5 }));
    dialog.dispatchEvent(new FakePointerEvent("pointerup", { clientX: 600, clientY: 200, pointerId: 5 }));
    assert.equal(closed, 1);

    // 6. closeOnOutside: false disables outside dismissal
    action.update?.({ onClose: () => { closed += 1; }, closeOnOutside: false });
    dialog.dispatchEvent(new FakePointerEvent("pointerdown", { clientX: 600, clientY: 200, pointerId: 6 }));
    dialog.dispatchEvent(new FakePointerEvent("pointerup", { clientX: 600, clientY: 200, pointerId: 6 }));
    assert.equal(closed, 1);

    action.destroy?.();
  });
});

test("fallback mode swallows outside clicks so the underlying map does not receive them", () => {
  withDom(({ document }) => {
    const map = document.createElement("div");
    document.body.append(map);
    let mapClicks = 0;
    map.addEventListener("click", () => { mapClicks += 1; });

    const dialog = document.createDialog(false);
    dialog.rect = { left: 100, top: 100, right: 500, bottom: 500, width: 400, height: 400 };
    document.body.append(dialog);

    let closed = 0;
    const action = modalDialog(dialog as unknown as HTMLDialogElement, {
      onClose: () => { closed += 1; },
      closeOnOutside: false,
    });

    // Even with closeOnOutside: false, fallback outside click is swallowed
    map.dispatchEvent(new FakePointerEvent("pointerdown", { clientX: 20, clientY: 20, pointerId: 1 }));
    map.dispatchEvent(new FakePointerEvent("pointerup", { clientX: 20, clientY: 20, pointerId: 1 }));
    const clickNoClose = new FakeEvent("click", { bubbles: true, cancelable: true });
    map.dispatchEvent(clickNoClose);
    assert.equal(closed, 0);
    assert.equal(clickNoClose.defaultPrevented, true);
    assert.equal(mapClicks, 0);

    // With closeOnOutside: true, outside tap closes and still swallows the click
    action.update?.({ onClose: () => { closed += 1; }, closeOnOutside: true });
    map.dispatchEvent(new FakePointerEvent("pointerdown", { clientX: 20, clientY: 20, pointerId: 2 }));
    map.dispatchEvent(new FakePointerEvent("pointerup", { clientX: 20, clientY: 20, pointerId: 2 }));
    action.destroy?.();
    const clickClose = new FakeEvent("click", { bubbles: true, cancelable: true });
    map.dispatchEvent(clickClose);
    assert.equal(closed, 1);
    assert.equal(clickClose.defaultPrevented, true);
    assert.equal(mapClicks, 0);
  });
});

test("inert modal during outro is ignored by hasOpenModal, Escape, and outside pointers", () => {
  withDom(({ document }) => {
    const dialog = document.createDialog(true);
    dialog.rect = { left: 100, top: 100, right: 500, bottom: 500, width: 400, height: 400 };
    document.body.append(dialog);

    let closed = 0;
    const action = modalDialog(dialog as unknown as HTMLDialogElement, {
      onClose: () => { closed += 1; },
      closeOnOutside: true,
    });
    assert.equal(hasOpenModal(), true);

    // Simulate Svelte transition marking an outroing dialog inert
    dialog.inert = true;
    assert.equal(hasOpenModal(), false);

    const escape = new FakeKeyboardEvent("keydown", { key: "Escape" });
    dialog.dispatchEvent(escape);
    assert.equal(escape.defaultPrevented, false);
    assert.equal(closed, 0);

    dialog.dispatchEvent(new FakePointerEvent("pointerdown", { clientX: 20, clientY: 20, pointerId: 1 }));
    dialog.dispatchEvent(new FakePointerEvent("pointerup", { clientX: 20, clientY: 20, pointerId: 1 }));
    assert.equal(closed, 0);

    action.destroy?.();
  });
});
