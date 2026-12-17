/**
 * Shared browser geolocation request, accuracy normalization, and failure mapping.
 *
 * Startup (`entrypoints/main.ts`) and explicit "Locate me" (`LayerManager.locate`)
 * both route through here so they share one accuracy normalization rule, one
 * permission check, and one in-flight request instead of racing or triggering
 * duplicate browser prompts.
 */

export const GEOLOCATION_OPTIONS: PositionOptions = {
  timeout: 15_000,
};

export interface GeolocationCoordsLike {
  latitude: number;
  longitude: number;
  accuracy?: number | null;
}

export interface GeolocationPositionLike {
  coords: GeolocationCoordsLike;
}

export interface GeolocationErrorLike {
  code?: number;
}

export interface GeolocationProviderLike {
  getCurrentPosition(
    success: (position: GeolocationPositionLike) => void,
    error?: (err: GeolocationErrorLike) => void,
    options?: PositionOptions,
  ): void;
}

export interface PermissionsLike {
  query(descriptor: { name: string }): Promise<{ state?: string }>;
}

export interface GeolocationEnvironment {
  geolocation?: GeolocationProviderLike | null;
  permissions?: PermissionsLike | null;
}

export interface LocationFix {
  lat: number;
  lon: number;
  accuracy: number;
}

export type GeolocationFailureReason =
  | "unsupported"
  | "permission_denied"
  | "position_unavailable"
  | "timeout";

export type GeolocationResult =
  | { ok: true; fix: LocationFix }
  | { ok: false; reason: GeolocationFailureReason };

export interface GeolocationRequester {
  request(): Promise<GeolocationResult>;
  isInFlight(): boolean;
}

/**
 * Normalize a browser-reported accuracy radius in metres to a finite
 * non-negative number so startup and explicit locate pass identical values.
 */
export function normaliseAccuracy(accuracy: unknown): number {
  return typeof accuracy === "number" && Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : 0;
}

/**
 * Extract validated coordinates and normalized accuracy from a browser
 * `GeolocationPosition`. Returns `null` when coordinates are not finite.
 */
export function extractLocationFix(position: GeolocationPositionLike | null | undefined): LocationFix | null {
  const coords = position?.coords;
  if (!coords || !Number.isFinite(coords.latitude) || !Number.isFinite(coords.longitude)) {
    return null;
  }
  return {
    lat: coords.latitude,
    lon: coords.longitude,
    accuracy: normaliseAccuracy(coords.accuracy),
  };
}

/** Map a `GeolocationPositionError.code` (1/2/3) to a structured failure reason. */
export function failureReasonFromCode(code: unknown): GeolocationFailureReason {
  switch (code) {
    case 1:
      return "permission_denied";
    case 2:
      return "position_unavailable";
    case 3:
      return "timeout";
    default:
      return "position_unavailable";
  }
}

/** Return the localization key for plain-text recovery guidance on locate failure. */
export function geolocationToastKey(reason: GeolocationFailureReason): string {
  return `chrome.locate_error.${reason}`;
}

function defaultEnvironment(): GeolocationEnvironment {
  if (typeof navigator === "undefined") return {};
  return {
    geolocation: "geolocation" in navigator ? navigator.geolocation : null,
    permissions: "permissions" in navigator ? navigator.permissions : null,
  };
}

async function queryPermissionState(env: GeolocationEnvironment): Promise<string | null> {
  try {
    const status = await env.permissions?.query({ name: "geolocation" });
    return typeof status?.state === "string" ? status.state : null;
  } catch {
    return null;
  }
}

/**
 * Build a geolocation requester that deduplicates concurrent `getCurrentPosition`
 * calls and checks `navigator.permissions` before prompting.
 */
export function createGeolocationRequester(
  getEnv: () => GeolocationEnvironment = defaultEnvironment,
): GeolocationRequester {
  let inFlight: Promise<GeolocationResult> | null = null;

  const request = (): Promise<GeolocationResult> => {
    if (inFlight) return inFlight;

    const promise = (async (): Promise<GeolocationResult> => {
      const env = getEnv();
      const geo = env.geolocation;
      if (!geo || typeof geo.getCurrentPosition !== "function") {
        return { ok: false, reason: "unsupported" };
      }

      const permissionState = await queryPermissionState(env);
      if (permissionState === "denied") {
        return { ok: false, reason: "permission_denied" };
      }

      return new Promise<GeolocationResult>((resolve) => {
        try {
          geo.getCurrentPosition(
            (position) => {
              const fix = extractLocationFix(position);
              resolve(fix ? { ok: true, fix } : { ok: false, reason: "position_unavailable" });
            },
            (err) => {
              resolve({ ok: false, reason: failureReasonFromCode(err?.code) });
            },
            GEOLOCATION_OPTIONS,
          );
        } catch {
          resolve({ ok: false, reason: "position_unavailable" });
        }
      });
    })().finally(() => {
      if (inFlight === promise) inFlight = null;
    });

    inFlight = promise;
    return promise;
  };

  return {
    request,
    isInFlight: () => inFlight !== null,
  };
}

const sharedRequester = createGeolocationRequester();

/** Request the current browser location through the shared deduplicated requester. */
export function requestGeolocation(): Promise<GeolocationResult> {
  return sharedRequester.request();
}
