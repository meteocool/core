/**
 * Modal `<dialog>` lifecycle action (`modalDialog`) and open-modal query
 * (`hasOpenModal`).
 *
 * Uses native `HTMLDialogElement.prototype.showModal()` when available so the
 * browser manages top-layer stacking and background `inert` state without
 * redundant `role="dialog"` / `aria-modal` attributes. When `showModal` is
 * unavailable (legacy WebViews or test stubs), falls back to `[open]`,
 * `role="dialog"`, `aria-modal="true"`, `.fallback-modal`, and explicit
 * `Tab`/`Shift+Tab` containment.
 */

export interface ModalDialogParams {
  onClose: () => void;
  closeOnOutside?: boolean;
}

interface ModalEntry {
  node: HTMLDialogElement;
  opener: HTMLElement | null;
  onClose: () => void;
  closeOnOutside: boolean;
  usedNative: boolean;
}

const OPEN_MODAL_SELECTOR = "dialog:modal, [role='dialog'][aria-modal='true'], [role='alertdialog'][aria-modal='true']";
const FALLBACK_MODAL_SELECTOR = "[role='dialog'][aria-modal='true'], [role='alertdialog'][aria-modal='true']";
const FOCUSABLE_SELECTOR = [
  "a[href]",
  "area[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "details > summary:first-of-type",
  "[contenteditable]:not([contenteditable='false'])",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

const modalStack: ModalEntry[] = [];
let listenersAttached = false;
let outsidePointer: { entry: ModalEntry; pointerId: number | undefined } | null = null;
let pendingClickSwallow: { targetWindow: Window; timer: ReturnType<typeof setTimeout> } | null = null;

function isInert(node: Element): boolean {
  return Boolean((node as HTMLElement).inert) || Boolean(node.closest("[inert]"));
}

/**
 * Whether any non-inert modal dialog is currently open in the document (native
 * modal `<dialog>` via `showModal()` or a fallback ARIA modal `<dialog>`).
 */
export function hasOpenModal(): boolean {
  if (typeof document === "undefined") return false;
  try {
    return Array.from(document.querySelectorAll(OPEN_MODAL_SELECTOR)).some((el) => !isInert(el));
  } catch {
    return Array.from(document.querySelectorAll(FALLBACK_MODAL_SELECTOR)).some((el) => !isInert(el));
  }
}

function closestModal(target: Element): Element | null {
  try {
    return target.closest(OPEN_MODAL_SELECTOR);
  } catch {
    return target.closest(FALLBACK_MODAL_SELECTOR);
  }
}

function isInsideRect(event: PointerEvent, node: HTMLElement): boolean {
  const rect = node.getBoundingClientRect();
  return (
    event.clientX >= rect.left
    && event.clientX <= rect.right
    && event.clientY >= rect.top
    && event.clientY <= rect.bottom
  );
}

function isOutsideEvent(event: PointerEvent, node: HTMLElement): boolean {
  const target = event.target as Node | null;
  if (target && target !== node && node.contains(target)) return false;
  return !isInsideRect(event, node);
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const candidates = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  const checkedRadios = new Map<string, HTMLInputElement>();
  for (const el of candidates) {
    if (el.tagName === "INPUT" && (el as HTMLInputElement).type === "radio") {
      const radio = el as HTMLInputElement;
      if (radio.name && radio.checked) checkedRadios.set(radio.name, radio);
    }
  }
  return candidates.filter((el) => {
    if ((el as HTMLButtonElement).disabled) return false;
    if (el.closest("[inert], [hidden]")) return false;
    if (el.tagName === "INPUT" && (el as HTMLInputElement).type === "radio") {
      const radio = el as HTMLInputElement;
      if (radio.name) {
        const checked = checkedRadios.get(radio.name);
        if (checked && checked !== radio) return false;
      }
    }
    if (typeof el.getClientRects === "function" && el.getClientRects().length === 0) return false;
    if (typeof getComputedStyle === "function") {
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none") return false;
    }
    return true;
  });
}

function trapTab(event: KeyboardEvent, node: HTMLElement) {
  const focusables = getFocusableElements(node);
  if (focusables.length === 0) {
    event.preventDefault();
    node.focus({ preventScroll: true });
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement as HTMLElement | null;
  if (event.shiftKey) {
    if (active === first || active === node || !active || !node.contains(active)) {
      event.preventDefault();
      last.focus({ preventScroll: true });
    }
  } else if (active === last || active === node || !active || !node.contains(active)) {
    event.preventDefault();
    first.focus({ preventScroll: true });
  }
}

function onWindowKeydown(event: KeyboardEvent) {
  const top = modalStack[modalStack.length - 1];
  if (!top || event.defaultPrevented || isInert(top.node)) return;

  const targetModal = event.target instanceof Element ? closestModal(event.target) : null;
  if (targetModal && targetModal !== top.node) return;

  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    top.onClose();
    return;
  }

  if (event.key === "Tab") {
    trapTab(event, top.node);
  }
}

function clearClickSwallow() {
  if (!pendingClickSwallow) return;
  clearTimeout(pendingClickSwallow.timer);
  pendingClickSwallow.targetWindow.removeEventListener("click", onSwallowClick, true);
  pendingClickSwallow = null;
}

function onSwallowClick(event: MouseEvent) {
  clearClickSwallow();
  event.preventDefault();
  event.stopPropagation();
}

function scheduleClickSwallow() {
  clearClickSwallow();
  if (typeof window === "undefined") return;
  const targetWindow = window;
  targetWindow.addEventListener("click", onSwallowClick, true);
  const timer = setTimeout(clearClickSwallow, 0);
  pendingClickSwallow = { targetWindow, timer };
}

function onWindowPointerDown(event: PointerEvent) {
  clearClickSwallow();
  const top = modalStack[modalStack.length - 1];
  if (!top || isInert(top.node)) return;
  const targetModal = event.target instanceof Element ? closestModal(event.target) : null;
  if (targetModal && targetModal !== top.node) return;
  if (event.pointerType === "mouse" && event.button !== 0) return;
  if (isOutsideEvent(event, top.node)) {
    outsidePointer = { entry: top, pointerId: event.pointerId };
    if (!top.usedNative) event.stopPropagation();
  } else {
    outsidePointer = null;
  }
}

function onWindowPointerUp(event: PointerEvent) {
  const pending = outsidePointer;
  const top = modalStack[modalStack.length - 1];
  if (!pending || event.pointerId !== pending.pointerId) return;
  outsidePointer = null;
  if (!top || pending.entry !== top || isInert(top.node)) return;
  if (!top.usedNative) event.stopPropagation();
  if (isOutsideEvent(event, top.node)) {
    if (!top.usedNative) scheduleClickSwallow();
    if (top.closeOnOutside) top.onClose();
  }
}

function onWindowPointerCancel(event: PointerEvent) {
  if (outsidePointer && event.pointerId === outsidePointer.pointerId) {
    outsidePointer = null;
  }
}

function attachWindowListeners() {
  if (listenersAttached || typeof window === "undefined") return;
  window.addEventListener("keydown", onWindowKeydown, true);
  window.addEventListener("pointerdown", onWindowPointerDown, true);
  window.addEventListener("pointerup", onWindowPointerUp, true);
  window.addEventListener("pointercancel", onWindowPointerCancel, true);
  listenersAttached = true;
}

function detachWindowListeners() {
  if (!listenersAttached || typeof window === "undefined") return;
  window.removeEventListener("keydown", onWindowKeydown, true);
  window.removeEventListener("pointerdown", onWindowPointerDown, true);
  window.removeEventListener("pointerup", onWindowPointerUp, true);
  window.removeEventListener("pointercancel", onWindowPointerCancel, true);
  listenersAttached = false;
}

function restoreOpenerFocus(opener: HTMLElement | null, closedNode: HTMLDialogElement) {
  const under = modalStack[modalStack.length - 1];
  if (under) {
    if (opener && opener !== closedNode && opener.isConnected && under.node.contains(opener)) {
      opener.focus({ preventScroll: true });
    } else if (!under.node.contains(document.activeElement)) {
      under.node.focus({ preventScroll: true });
    }
    return;
  }

  if (!opener || opener === closedNode || !opener.isConnected) return;
  const active = document.activeElement;
  if (!active || active === document.body || active === document.documentElement || closedNode.contains(active)) {
    opener.focus({ preventScroll: true });
  }
}

/**
 * Svelte action turning a `<dialog>` into a managed modal with native
 * `showModal()` or a tested fallback, stacked opener restoration, `Tab`
 * containment, `Escape` / `cancel` dismissal, and outside-pointer dismissal.
 */
export function modalDialog(node: HTMLDialogElement, params: ModalDialogParams) {
  const opener = (typeof document !== "undefined" ? document.activeElement : null) as HTMLElement | null;
  const usedNative = typeof node.showModal === "function";

  const entry: ModalEntry = {
    node,
    opener: opener && opener !== node ? opener : null,
    onClose: params.onClose,
    closeOnOutside: params.closeOnOutside ?? true,
    usedNative,
  };

  modalStack.push(entry);
  attachWindowListeners();

  if (usedNative) {
    if (!node.open) node.showModal();
  } else {
    node.setAttribute("open", "");
    node.setAttribute("role", "dialog");
    node.setAttribute("aria-modal", "true");
    node.classList.add("fallback-modal");
  }

  if (typeof document !== "undefined" && !node.contains(document.activeElement)) {
    node.focus({ preventScroll: true });
  }

  const onCancel = (event: Event) => {
    event.preventDefault();
    if (modalStack[modalStack.length - 1] === entry) entry.onClose();
  };
  node.addEventListener("cancel", onCancel);

  return {
    update(next: ModalDialogParams) {
      entry.onClose = next.onClose;
      entry.closeOnOutside = next.closeOnOutside ?? true;
    },
    destroy() {
      const idx = modalStack.indexOf(entry);
      const wasTopmost = idx !== -1 && idx === modalStack.length - 1;
      if (idx !== -1) modalStack.splice(idx, 1);

      // Preserve the outer opener across same-tick or outro swaps (e.g. Settings -> About).
      for (const other of modalStack) {
        if (other.opener && (other.opener === node || node.contains(other.opener))) {
          other.opener = entry.opener;
        }
      }

      if (outsidePointer?.entry === entry) outsidePointer = null;
      node.removeEventListener("cancel", onCancel);

      if (usedNative) {
        if (node.open && typeof node.close === "function") node.close();
      } else {
        node.removeAttribute("open");
        node.removeAttribute("role");
        node.removeAttribute("aria-modal");
        node.classList.remove("fallback-modal");
      }

      if (modalStack.length === 0) detachWindowListeners();
      if (wasTopmost) restoreOpenerFocus(entry.opener, node);
    },
  };
}
