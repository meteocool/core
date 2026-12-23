<script lang="ts">
/**
 * The foot of the pause screen on the flight's own page (FlightDeck.svelte):
 * whose the flight is, the page's menu where there is room for it, and the
 * way back to the radar map, as the page has them before take-off
 * (components/meteoair/Landing.svelte). In the apps, no menu: the way back
 * is to the app's own map. Beside it the way on, where no thumb has its own
 * (TouchControls.svelte), and the link to this moment where it can be sent,
 * offered to a friend with the picture it is of.
 * It closes, for more of the view: until the flight is next paused.
 */
import logo from "../../../assets/logo.svg";
import { _ } from "svelte-i18n";
import { faPlaneDeparture } from "@fortawesome/free-solid-svg-icons/faPlaneDeparture";
import { faArrowLeft } from "@fortawesome/free-solid-svg-icons/faArrowLeft";
import { faPlay } from "@fortawesome/free-solid-svg-icons/faPlay";
import { faXmark } from "@fortawesome/free-solid-svg-icons/faXmark";
import Icon from "../../Icon.svelte";
import { DeviceDetect } from "../../../lib/DeviceDetect";
import { radarMapHref } from "../../../lib/studio/flightPage";
import { shareIcon } from "../../../lib/shareSupport";

/** Resume the flight; none under a finger, where the touch controls' own button does. */
export let resume: (() => void) | null = null;
/** Send the link to this moment, from the control asked with; none where there is no way to. */
export let share: ((anchor: Element | null) => void) | null = null;
/** The paused view, small, as a data URL: what the link is of. None until it is read, or where it cannot be. */
export let still: string | null = null;
export let close: () => void;

const inApp = DeviceDetect.isApp();
/* As the page's own: meteocool.com on the web, the app's map in the apps. */
const mapHref = inApp ? radarMapHref() : "https://meteocool.com/";
</script>

<div class="pause-banner">
  <p class="brand">
    <Icon icon={faPlaneDeparture} />
    <span>meteoair</span>
    <small>{$_("studio.flight.page.by")}</small>
  </p>
  {#if !inApp}
    <nav class="links">
      <a href="/archive">{$_("chrome.archive.storm_days")}</a>
      <a href="imprint.html" target="_blank" rel="noopener">{$_("studio.flight.page.imprint")}</a>
      <a href="privacy.html" target="_blank" rel="noopener">{$_("studio.flight.page.privacy")}</a>
    </nav>
  {/if}
  <a class="home" href={mapHref}>
    <Icon icon={faArrowLeft} />
    <img src={logo} alt="" />
    <span>{$_("studio.flight.plan.back")}</span>
  </a>
  {#if share}
    <button type="button" class="share" class:pictured={still !== null} on:click={(event) => share?.(event.currentTarget)}
      title={$_("studio.flight.share.friend_title")}>
      {#if still}<img class="still" src={still} alt="" />{/if}
      <span>{$_("studio.flight.share.friend")}</span>
      <Icon icon={shareIcon()} />
    </button>
  {/if}
  {#if resume}
    <button type="button" class="resume" on:click={resume}>
      <Icon icon={faPlay} />
      <span>{$_("studio.flight.touch.resume")}</span>
      <kbd>P</kbd>
    </button>
  {/if}
  <button type="button" class="close" on:click={close} title={$_("close")} aria-label={$_("close")}>
    <Icon icon={faXmark} />
  </button>
</div>

<style>
  /* Low in the middle, clear of the licences on the right and of a phone's home bar. */
  .pause-banner {
    position: absolute;
    left: 50%;
    bottom: max(16px, calc(var(--mc-safe-bottom) + 6px));
    display: flex;
    align-items: center;
    gap: 14px;
    max-width: calc(100% - 180px);
    box-sizing: border-box;
    padding: 8px 10px 8px 20px;
    border-radius: var(--mc-radius-pill);
    color: #f4f6f8;
    font-family: var(--mc-font);
    white-space: nowrap;
    transform: translateX(-50%);
    pointer-events: auto !important;
    /* Dark in either theme, as the page's own wash is: it stands over the view. */
    border: 1px solid rgba(255, 255, 255, 0.12);
    background: rgba(7, 11, 17, 0.66);
    -webkit-backdrop-filter: blur(12px);
    backdrop-filter: blur(12px);
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35);
  }
  .brand {
    display: flex;
    align-items: baseline;
    gap: 8px;
    margin: 0 8px 0 0;
    color: var(--mc-orange);
    font-size: 14px;
  }
  .brand span { color: #f4f6f8; font-size: 19px; font-weight: 700; letter-spacing: -0.02em; }
  .brand small { color: rgba(244, 246, 248, 0.6); font-size: 12px; }
  .links { display: flex; gap: 16px; margin-right: 8px; font-size: 13px; }
  .links a { color: rgba(244, 246, 248, 0.6); text-decoration: none; pointer-events: auto; }
  .links a:hover { color: #f4f6f8; }
  .links a:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }

  /* The way back, as the page has it: meteocool's blue, its logo, and a glow that breathes. */
  .home {
    position: relative;
    isolation: isolate;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 44px;
    padding: 0 18px 0 14px;
    border-radius: var(--mc-radius-pill);
    background: #0a84ff;
    color: #fff;
    font: 650 15px/1 var(--mc-font);
    text-decoration: none;
    box-shadow: 0 8px 24px rgba(10, 132, 255, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.28);
    transition: transform 0.12s ease, background-color 0.12s ease;
    pointer-events: auto;
  }
  .home img { width: 26px; height: 26px; filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.3)); }
  .home :global(svg) { width: 13px; height: 13px; }
  .home:hover { background: #409cff; transform: translateY(-1px); }
  .home:active { transform: translateY(0) scale(0.98); }
  .home:focus-visible { outline: 3px solid #fff; outline-offset: 3px; }

  /* The way on: as large as the way back, in the orange the page's way in has. */
  .resume {
    position: relative;
    isolation: isolate;
    display: inline-flex;
    align-items: center;
    gap: 10px;
    height: 44px;
    padding: 0 16px 0 20px;
    border: 0;
    border-radius: var(--mc-radius-pill);
    background: var(--mc-orange);
    color: #1a1205;
    font: 650 15px/1 var(--mc-font);
    cursor: pointer;
    box-shadow: 0 8px 24px rgba(255, 149, 0, 0.32);
    transition: transform 0.12s ease, background-color 0.12s ease;
    pointer-events: auto;
  }
  .resume :global(svg) { width: 13px; height: 13px; }
  .resume kbd {
    padding: 3px 6px;
    border-radius: 5px;
    background: rgba(26, 18, 5, 0.14);
    font: 700 11px/1 var(--mc-font);
  }
  .resume:hover { background: color-mix(in srgb, var(--mc-orange) 86%, #fff); transform: translateY(-1px); }
  .resume:active { transform: translateY(0) scale(0.98); }
  .resume:focus-visible { outline: 3px solid #fff; outline-offset: 3px; }

  /* The link to this moment, for a friend: the picture it is of, what it does, and the platform's share mark. */
  .share {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    flex: none;
    height: 44px;
    padding: 0 16px;
    border: 1px solid rgba(255, 255, 255, 0.22);
    border-radius: var(--mc-radius-pill);
    background: rgba(255, 255, 255, 0.1);
    color: #f4f6f8;
    font: 650 15px/1 var(--mc-font);
    cursor: pointer;
    pointer-events: auto;
    transition: transform 0.12s ease, background-color 0.12s ease;
  }
  .share.pictured { padding-left: 4px; }
  .share .still {
    width: 64px;
    height: 36px;
    border-radius: 999px 6px 6px 999px;
    object-fit: cover;
    box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.2);
  }
  .share :global(svg) { width: 14px; height: 14px; opacity: 0.85; }
  .share:active { transform: scale(0.98); }
  .share:hover { background: rgba(255, 255, 255, 0.18); transform: translateY(-1px); }
  .share:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }

  /* Its way shut: small, on its top right corner, so it takes nothing from the row. */
  .close {
    position: absolute;
    top: -9px;
    right: -9px;
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 1px solid rgba(255, 255, 255, 0.2);
    border-radius: 50%;
    background: rgba(28, 32, 40, 0.95);
    color: rgba(244, 246, 248, 0.85);
    cursor: pointer;
    pointer-events: auto;
  }
  .close :global(svg) { width: 11px; height: 11px; }
  .close:hover { background: rgba(48, 54, 66, 0.98); color: #fff; }
  .close:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
  .home::before {
    content: "";
    position: absolute;
    inset: -4px;
    z-index: -1;
    border-radius: inherit;
    background: #0a84ff;
    filter: blur(14px);
    opacity: 0.42;
    pointer-events: none;
    animation: breathe 5.2s ease-in-out infinite alternate;
  }
  @keyframes breathe {
    from { opacity: 0.3; transform: scale(0.97); }
    to { opacity: 0.55; transform: scale(1.03); }
  }
  @media (prefers-reduced-motion: reduce) {
    .home::before { animation: none; }
  }

  /* Short of room, the menu goes first, then the words beside the name, the name, and the share button's words. */
  @container mc-frame (max-width: 1180px) {
    .links { display: none; }
  }
  /* A phone on its side: the words beside the name go, and the banner may come nearer the licences. */
  @container mc-frame (max-width: 900px) {
    .pause-banner { gap: 10px; max-width: calc(100% - 130px); padding-left: 16px; }
    .brand { margin-right: 4px; }
    .brand small { display: none; }
    .brand span { font-size: 17px; }
  }
  @container mc-frame (max-width: 720px) {
    .brand { display: none; }
    .pause-banner { padding-left: 10px; }
  }
  @container mc-frame (max-width: 560px) {
    .pause-banner { gap: 14px; padding-left: 14px; max-width: calc(100% - 24px); bottom: max(40px, calc(var(--mc-safe-bottom) + 30px)); }
    .brand small { display: none; }
  }
  @container mc-frame (max-width: 480px) {
    .share span { display: none; }
  }
</style>
