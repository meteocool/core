/**
 * The two files that let a shared map link open in the apps when they are
 * installed: Apple's apple-app-site-association for iOS universal links, and
 * Digital Asset Links' assetlinks.json for Android App Links.
 *
 * A shared link (src/lib/shareLink.ts) is always the site's root with the
 * map's state in the query, so that is claimed; and a flight's link
 * (src/lib/studio/flightLink.ts) is meteoair.html, which an app opens in its
 * own meteoair mode, on every host but one (`claimsFlightLinks`). The pages
 * the apps load themselves (ios.html, android.html), the API paths they call
 * and the bare root, which is the website, stay in the browser.
 *
 * Served on every hostname of every environment. An app is handed only the
 * hosts it claims itself: Android's intent filter and iOS up to 4.2.0 have
 * app.meteocool.com alone, iOS from 4.3.0 next, meteocool.com and
 * meteocool.de too (its entitlements). A link opens on the deployment the app
 * is set to, whichever host it names.
 *
 * Both files must be answered directly, without a redirect, as JSON: Apple
 * and Android both ask for that. (Apple's CDN does follow the redirect from
 * meteocool.de and the www names to meteocool.com, so those have its file.)
 *
 * Kept free of Worker globals beyond Response, so the tests can run it under
 * Node.
 */

/** Team ID and bundle ID of the iOS app, as its provisioning profile has them. */
const IOS_APP_ID = "4L2672L4VX.org.frcy.app.meteocool";

/** The Android app's package, in both its Play and F-Droid builds. */
const ANDROID_PACKAGE = "com.meteocool";

/**
 * SHA-256 fingerprints of the certificates the Android release builds are
 * signed with, as `AB:CD:...`. Empty for now, so App Links stay unverified and
 * Android asks which app to open a link in. The Play build's is in Play
 * Console under App integrity (the app signing key, not the upload key);
 * F-Droid signs with a key of its own, which needs its own entry.
 */
const ANDROID_CERT_FINGERPRINTS: string[] = [];

/** The one host iOS apps from before flights claim. */
const OLD_IOS_HOST = "app.meteocool.com";

/**
 * Whether the iOS app is handed `hostname`'s meteoair.html links, flights' and
 * the page's own. Not app.meteocool.com's, until iOS 4.3.0 is out and in use:
 * this file is read from here, not from the app, so 4.2.0, which claims that
 * host, would be handed them too and open the map, doing nothing with the
 * flight. Every iOS app that claims another host opens flights. The Android
 * app claims them in its own manifest, release by release, and needs nothing
 * here.
 */
export function claimsFlightLinks(hostname: string): boolean {
  return hostname.toLowerCase() !== OLD_IOS_HOST;
}

/** What the iOS app claims: the map's root with a query; and with `flights`, meteoair.html, with or without one. */
export function appLinkComponents(flights: boolean): Array<Record<string, string>> {
  return [
    {
      "/": "/",
      // At least one character: a query is what makes the root a link
      // to somewhere on the map rather than the website.
      "?": "?*",
      comment: "A shared map link: the root, with the map's state in the query",
    },
    ...(flights ? [
      { "/": "/meteoair.html", comment: "A flight's link, or the flight's page: opened in the app's meteoair mode" },
      { "/": "/meteoair", comment: "The same without its extension" },
    ] : []),
  ];
}

export const APPLE_APP_SITE_ASSOCIATION_PATH = "/.well-known/apple-app-site-association";
export const ASSET_LINKS_PATH = "/.well-known/assetlinks.json";

/** Apple's file, as `hostname` answers it. */
export function appleAppSiteAssociation(hostname: string) {
  return {
    applinks: {
      details: [
        {
          appIDs: [IOS_APP_ID],
          components: appLinkComponents(claimsFlightLinks(hostname)),
        },
      ],
    },
  };
}

export const assetLinks = [
  {
    relation: ["delegate_permission/common.handle_all_urls"],
    target: {
      namespace: "android_app",
      package_name: ANDROID_PACKAGE,
      sha256_cert_fingerprints: ANDROID_CERT_FINGERPRINTS,
    },
  },
];

/** The response for one of the two files on `hostname`, or null for any other path. */
export function appLinksResponse(hostname: string, pathname: string): Response | null {
  const body = pathname === APPLE_APP_SITE_ASSOCIATION_PATH ? appleAppSiteAssociation(hostname)
    : pathname === ASSET_LINKS_PATH ? assetLinks
    : null;
  if (body === null) return null;
  return new Response(JSON.stringify(body), {
    headers: {
      "Content-Type": "application/json",
      // Apple's CDN fetches it on its own schedule anyway; an hour keeps a
      // change from waiting on a browser's cache as well.
      "Cache-Control": "public, max-age=3600",
    },
  });
}
