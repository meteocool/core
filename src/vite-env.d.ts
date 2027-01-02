/// <reference types="svelte" />
/// <reference types="vite/client" />

// Injected by vite.config.ts from COMMIT_REF / GITHUB_SHA.
declare const __GIT_COMMIT_HASH__: string;

// Set in .env and .env.production; see src/features.ts.
interface ImportMetaEnv {
  readonly VITE_FEATURE_STORM_STYLES?: string;
  readonly VITE_FEATURE_STUDIO?: string;
  readonly VITE_FEATURE_KONRAD_CELLS?: string;
  readonly VITE_FEATURE_METEOAIR?: string;
  readonly VITE_FEATURE_PLACE_SEARCH?: string;
  readonly VITE_FEATURE_STORM_TOUR?: string;
  readonly VITE_FEATURE_SKYWATCH?: string;
  readonly VITE_FEATURE_STORM_APPROACH?: string;
  readonly VITE_FEATURE_SATELLITE_LIGHTNING?: string;
  readonly VITE_FEATURE_CHASE_MODE?: string;
  readonly VITE_FEATURE_TILT_TOUR?: string;
  readonly VITE_FEATURE_STORM_SCALE?: string;
  readonly VITE_FEATURE_OUTFLOW_VIEW?: string;
  readonly VITE_FEATURE_SATELLITE_INFO?: string;
  readonly VITE_FEATURE_RAIN_TOTALS?: string;
  // Set in .env.next alone; see src/lib/cloudStyle.ts.
  readonly VITE_DEFAULT_CLOUD_STYLE?: string;
}
