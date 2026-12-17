import assert from "node:assert/strict";
import test from "node:test";
import { get } from "svelte/store";
import { addMessages, init, locale } from "svelte-i18n";
import Feature from "ol/Feature";
import en from "../../src/locale/en.json";
import de from "../../src/locale/de.json";
import { inspectLatLon, latLon } from "../../src/stores.ts";
import {
  createGeolocationRequester,
  extractLocationFix,
  failureReasonFromCode,
  geolocationToastKey,
  normaliseAccuracy,
  type GeolocationEnvironment,
  type GeolocationErrorLike,
  type GeolocationPositionLike,
} from "../../src/lib/geolocation.ts";
import { LayerManager } from "../../src/lib/LayerManager.ts";

addMessages("en", en);
addMessages("de", de);
void init({ fallbackLocale: "en", initialLocale: "en" });
void locale.set("en");

function nestedKey(obj: Record<string, unknown>, key: string): unknown {
  return key.split(".").reduce<unknown>((acc, part) => (acc && typeof acc === "object" ? (acc as Record<string, unknown>)[part] : undefined), obj);
}

test("normaliseAccuracy keeps finite non-negative numbers and clamps invalid values to 0", () => {
  assert.equal(normaliseAccuracy(0), 0);
  assert.equal(normaliseAccuracy(5000), 5000);
  assert.equal(normaliseAccuracy(12.5), 12.5);
  assert.equal(normaliseAccuracy(-1), 0);
  assert.equal(normaliseAccuracy(-500), 0);
  assert.equal(normaliseAccuracy(Number.NaN), 0);
  assert.equal(normaliseAccuracy(Number.POSITIVE_INFINITY), 0);
  assert.equal(normaliseAccuracy(Number.NEGATIVE_INFINITY), 0);
  assert.equal(normaliseAccuracy(undefined), 0);
  assert.equal(normaliseAccuracy(null), 0);
});

test("extractLocationFix validates coordinates and normalises accuracy", () => {
  assert.deepEqual(
    extractLocationFix({ coords: { latitude: 48.137, longitude: 11.576, accuracy: 5000 } }),
    { lat: 48.137, lon: 11.576, accuracy: 5000 },
  );
  assert.deepEqual(
    extractLocationFix({ coords: { latitude: 48.137, longitude: 11.576, accuracy: Number.NaN } }),
    { lat: 48.137, lon: 11.576, accuracy: 0 },
  );
  assert.equal(
    extractLocationFix({ coords: { latitude: Number.NaN, longitude: 11.576, accuracy: 50 } }),
    null,
  );
});

test("failure reasons map to plain-text localized recovery strings in en and de", () => {
  assert.equal(failureReasonFromCode(1), "permission_denied");
  assert.equal(failureReasonFromCode(2), "position_unavailable");
  assert.equal(failureReasonFromCode(3), "timeout");
  assert.equal(failureReasonFromCode(99), "position_unavailable");

  const reasons = ["permission_denied", "position_unavailable", "timeout", "unsupported"] as const;
  for (const reason of reasons) {
    const key = geolocationToastKey(reason);
    for (const dict of [en, de]) {
      const value = nestedKey(dict as unknown as Record<string, unknown>, key);
      assert.equal(typeof value, "string", `${key} should exist`);
      assert.ok((value as string).length > 10, `${key} should not be empty`);
      assert.doesNotMatch(value as string, /[<>]/, `${key} must be plain text without HTML`);
    }
  }
});

test("createGeolocationRequester deduplicates concurrent startup and explicit requests", async () => {
  let calls = 0;
  let finish!: (pos: GeolocationPositionLike) => void;
  const env: GeolocationEnvironment = {
    permissions: { query: async () => ({ state: "prompt" }) },
    geolocation: {
      getCurrentPosition(success) {
        calls += 1;
        finish = success;
      },
    },
  };
  const requester = createGeolocationRequester(() => env);

  const startupPromise = requester.request();
  const explicitPromise = requester.request();
  const secondExplicit = requester.request();

  // Wait one microtask for async permissions.query to settle.
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(calls, 1);
  assert.equal(requester.isInFlight(), true);

  finish({ coords: { latitude: 48.137, longitude: 11.576, accuracy: 5000 } });
  const [r1, r2, r3] = await Promise.all([startupPromise, explicitPromise, secondExplicit]);
  assert.deepEqual(r1, { ok: true, fix: { lat: 48.137, lon: 11.576, accuracy: 5000 } });
  assert.deepEqual(r2, r1);
  assert.deepEqual(r3, r1);
  assert.equal(requester.isInFlight(), false);

  // Subsequent call after settlement triggers a fresh lookup.
  const retryPromise = requester.request();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(calls, 2);
  finish({ coords: { latitude: 48.14, longitude: 11.58, accuracy: 2500 } });
  const retryResult = await retryPromise;
  assert.deepEqual(retryResult, { ok: true, fix: { lat: 48.14, lon: 11.58, accuracy: 2500 } });
});

test("createGeolocationRequester skips getCurrentPosition when permission is denied", async () => {
  let calls = 0;
  const env: GeolocationEnvironment = {
    permissions: { query: async () => ({ state: "denied" }) },
    geolocation: {
      getCurrentPosition() {
        calls += 1;
      },
    },
  };
  const requester = createGeolocationRequester(() => env);

  assert.deepEqual(await requester.request(), { ok: false, reason: "permission_denied" });
  assert.deepEqual(await requester.request(), { ok: false, reason: "permission_denied" });
  assert.equal(calls, 0);
});

test("createGeolocationRequester reports unsupported when geolocation is missing and handles errors", async () => {
  const unsupported = createGeolocationRequester(() => ({ geolocation: null }));
  assert.deepEqual(await unsupported.request(), { ok: false, reason: "unsupported" });

  let errorCode = 2;
  const failing = createGeolocationRequester(() => ({
    permissions: { query: async () => { throw new Error("not supported"); } },
    geolocation: {
      getCurrentPosition(_success, error) {
        error?.({ code: errorCode } as GeolocationErrorLike);
      },
    },
  }));
  assert.deepEqual(await failing.request(), { ok: false, reason: "position_unavailable" });
  errorCode = 3;
  assert.deepEqual(await failing.request(), { ok: false, reason: "timeout" });
});

test("LayerManager.updateLocation preserves initial zoom when zoom=false/0 and preserves shared link center when focus=false", () => {
  const animations: Array<Record<string, unknown>> = [];
  const lookAts: Array<[unknown, unknown]> = [];
  const shownLocations: unknown[] = [];
  const accuracyFeature = new Feature();
  const positionFeature = new Feature();

  const self = {
    accuracyFeatures: [accuracyFeature],
    positionFeatures: [positionFeature],
    capabilities: {
      radar: {
        showLocation: (loc: unknown) => { shownLocations.push(loc); },
        lookAt: (center: unknown, zoom: unknown) => {
          lookAts.push([center, zoom]);
          return false;
        },
      },
    },
    currentCap: "radar",
    maps: [{
      getView: () => ({
        getZoom: () => 6.4,
        getCenter: () => [1_000_000, 6_500_000],
        animate: (opts: Record<string, unknown>) => { animations.push(opts); },
      }),
      render: () => {},
    }],
    forEachMap(cb: (map: unknown) => void) {
      this.maps.forEach(cb);
    },
  };

  // Shared link startup: zoom=false, focus=false -> marks 5000m circle, does not animate or move view.
  LayerManager.prototype.updateLocation.call(self, 48.137, 11.576, 5000, false, false);
  assert.equal(animations.length, 0);
  assert.equal(lookAts.length, 0);
  assert.deepEqual(shownLocations.at(-1), { lat: 48.137, lon: 11.576, accuracy: 5000 });
  assert.ok(accuracyFeature.getGeometry());

  // Normal startup (no shared link): zoom=false, focus=true -> animates center only, never touches zoom.
  LayerManager.prototype.updateLocation.call(self, 48.137, 11.576, 5000, false, true);
  assert.equal(animations.length, 1);
  assert.ok(Array.isArray(animations[0].center));
  assert.equal("zoom" in animations[0], false);
  assert.deepEqual(lookAts.at(-1), [[11.576, 48.137], null]);

  // Explicit locate: zoom=true, focus=true -> zooms according to accuracy (5000 m -> 8).
  LayerManager.prototype.updateLocation.call(self, 48.137, 11.576, 5000, true, true);
  assert.equal(animations.length, 2);
  assert.equal(animations[1].zoom, 8);
  assert.deepEqual(lookAts.at(-1), [[11.576, 48.137], 8]);

  // Non-finite coordinates clear both position and accuracy geometries cleanly.
  LayerManager.prototype.updateLocation.call(self, Number.NaN, 11.576, 5000, false, false);
  assert.equal(accuracyFeature.getGeometry(), undefined);
  assert.equal(positionFeature.getGeometry(), null);

  latLon.set(null);
});

test("LayerManager.locate retains inspectLatLon on failure, deduplicates clicks, and clears only on success", async () => {
  inspectLatLon.set([50.2, 9.2]);
  const updateCalls: unknown[][] = [];
  const appendedAlerts: Array<{ innerHTML: string; variant: string }> = [];
  let getCurrentPositionCalls = 0;

  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  let mode: "deny" | "timeout" | "success" = "deny";
  let finishPending: ((pos: GeolocationPositionLike) => void) | undefined;

  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      createElement: () => ({ toast() {} }),
      body: {
        append: (el: { innerHTML: string; variant: string }) => { appendedAlerts.push(el); },
      },
    },
  });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      permissions: { query: async () => ({ state: "prompt" }) },
      geolocation: {
        getCurrentPosition(
          success: (pos: GeolocationPositionLike) => void,
          error?: (err: GeolocationErrorLike) => void,
        ) {
          getCurrentPositionCalls += 1;
          if (mode === "deny") error?.({ code: 1 });
          else if (mode === "timeout") error?.({ code: 3 });
          else finishPending = success;
        },
      },
    },
  });

  const self = {
    locateInFlight: null as Promise<void> | null,
    updateLocation: (...args: unknown[]) => { updateCalls.push(args); },
  };

  try {
    await LayerManager.prototype.locate.call(self);
    assert.deepEqual(get(inspectLatLon), [50.2, 9.2]);
    assert.equal(updateCalls.length, 0);
    assert.equal(appendedAlerts.length, 1);
    assert.ok(appendedAlerts[0].innerHTML.includes(en.chrome.locate_error.permission_denied));
    assert.equal(appendedAlerts[0].variant, "warning");

    mode = "timeout";
    await LayerManager.prototype.locate.call(self);
    assert.deepEqual(get(inspectLatLon), [50.2, 9.2]);
    assert.equal(appendedAlerts.length, 2);
    assert.ok(appendedAlerts[1].innerHTML.includes(en.chrome.locate_error.timeout));

    mode = "success";
    const first = LayerManager.prototype.locate.call(self);
    const second = LayerManager.prototype.locate.call(self);
    assert.equal(first, second);
    assert.equal(LayerManager.prototype.isLocating.call(self), true);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(getCurrentPositionCalls, 3);
    (finishPending as ((pos: GeolocationPositionLike) => void) | undefined)?.({
      coords: { latitude: 48.137, longitude: 11.576, accuracy: 5000 },
    });
    await Promise.all([first, second]);
    assert.equal(LayerManager.prototype.isLocating.call(self), false);
    assert.equal(get(inspectLatLon), null);
    assert.deepEqual(updateCalls, [[48.137, 11.576, 5000, true, true]]);
  } finally {
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
    else delete (globalThis as Record<string, unknown>).navigator;
    if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
    else delete (globalThis as Record<string, unknown>).document;
    inspectLatLon.set(null);
  }
});
