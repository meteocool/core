/**
 * A row that scrolls sideways when it holds more than it has room for, and
 * says so by fading out the edge with more beyond it: no bar is drawn, and
 * a pill cut square reads as the end of the row. A list that scrolls up and
 * down likewise, with `"y"`.
 *
 * A Svelte action: it toggles `fade-start` and `fade-end` on the node as it
 * scrolls and as it or what it holds changes size. The fade itself is
 * `.mc-fade-x` and `.mc-fade-y` in src/glass.css.
 */
export function fadeEdges(node: HTMLElement, axis: "x" | "y" = "x"): { destroy(): void } {
  const update = () => {
    const [from, whole, shown] = axis === "x"
      ? [node.scrollLeft, node.scrollWidth, node.clientWidth]
      : [node.scrollTop, node.scrollHeight, node.clientHeight];
    node.classList.toggle("fade-start", from > 1);
    node.classList.toggle("fade-end", from + shown < whole - 1);
  };
  const observer = new ResizeObserver(update);
  observer.observe(node);
  for (const child of Array.from(node.children)) observer.observe(child);
  // One more in a row already full changes no size that is watched.
  const added = new MutationObserver(update);
  added.observe(node, { childList: true });
  node.addEventListener("scroll", update, { passive: true });
  update();
  return {
    destroy() {
      observer.disconnect();
      added.disconnect();
      node.removeEventListener("scroll", update);
    },
  };
}
