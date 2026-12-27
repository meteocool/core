/**
 * Where the share dialog sends a link: each service's own "post this" page,
 * opened in a new tab with the link and its title filled in.
 *
 * Pure, so the addresses are testable without a page.
 */

export type ShareTarget = "whatsapp" | "telegram" | "bluesky" | "email";

export interface SharedLink {
  url: string;
  title: string;
}

/** The order the dialog lists them in: mail, which no ad blocker hides, then the messengers, then the feed. */
export const TARGETS: readonly ShareTarget[] = ["email", "whatsapp", "telegram", "bluesky"];

/** The page that posts `link` on `target`. */
export function targetUrl(target: ShareTarget, { url, title }: SharedLink): string {
  const u = encodeURIComponent(url);
  const text = encodeURIComponent(title);
  const both = encodeURIComponent(`${title} ${url}`);
  switch (target) {
    case "whatsapp":
      return `https://wa.me/?text=${both}`;
    case "telegram":
      return `https://t.me/share/url?url=${u}&text=${text}`;
    case "bluesky":
      return `https://bsky.app/intent/compose?text=${both}`;
    case "email":
      return `mailto:?subject=${text}&body=${u}`;
  }
}
