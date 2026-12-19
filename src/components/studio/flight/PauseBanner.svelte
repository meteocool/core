<script lang="ts">
/**
 * The foot of the pause screen on the flight's own page (FlightDeck.svelte):
 * whose the flight is, the page's menu where there is room for it, and the
 * way back to the radar map, as the page has them before take-off
 * (components/meteoair/Landing.svelte). In the apps, no menu: the way back
 * is to the app's own map.
 */
import logo from "../../../assets/logo.svg";
import { _ } from "svelte-i18n";
import { faPlaneDeparture } from "@fortawesome/free-solid-svg-icons/faPlaneDeparture";
import { faArrowLeft } from "@fortawesome/free-solid-svg-icons/faArrowLeft";
import Icon from "../../Icon.svelte";
import { DeviceDetect } from "../../../lib/DeviceDetect";
import { radarMapHref } from "../../../lib/studio/flightPage";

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
</div>

<style>
  /* Low in the middle, clear of the licences on the right and of a phone's home bar. */
  .pause-banner {
    position: absolute;
    left: 50%;
    bottom: max(16px, calc(var(--mc-safe-bottom) + 6px));
    display: flex;
    align-items: center;
    gap: 22px;
    max-width: calc(100% - 180px);
    box-sizing: border-box;
    padding: 8px 8px 8px 20px;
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
    margin: 0;
    color: var(--mc-orange);
    font-size: 14px;
  }
  .brand span { color: #f4f6f8; font-size: 19px; font-weight: 700; letter-spacing: -0.02em; }
  .brand small { color: rgba(244, 246, 248, 0.6); font-size: 12px; }
  .links { display: flex; gap: 16px; font-size: 13px; }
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

  /* Short of room, the menu goes first, then the words beside the name. */
  @container mc-frame (max-width: 900px) {
    .links { display: none; }
  }
  @container mc-frame (max-width: 560px) {
    .pause-banner { gap: 14px; padding-left: 14px; max-width: calc(100% - 24px); bottom: max(40px, calc(var(--mc-safe-bottom) + 30px)); }
    .brand small { display: none; }
  }
</style>
