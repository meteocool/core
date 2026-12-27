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
 * hosts it claims itself: Android up to 4.1.2 and iOS up to 4.2.0 have
 * app.meteocool.com alone, Android from 4.1.3 meteocool.com too (its intent
 * filters), iOS from 4.3.0 next, meteocool.com and meteocool.de (its
 * entitlements). A link opens on the deployment the app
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
 * signed with, as `AB:CD:...`. An installed app whose certificate is not here
 * stays unverified, and its links open in the browser. The Play build's is in
 * Play Console under App integrity (the app signing key, not the upload key),
 * and `pm get-app-links` prints it on a phone with that build. F-Droid signs
 * with a key of its own, the `signer` in its index.
 */
const ANDROID_CERT_FINGERPRINTS: string[] = [
  // Play
  "91:8B:0F:D4:6B:81:8C:27:73:21:B4:74:67:20:45:9A:99:81:52:DE:C7:EA:90:08:63:A1:89:CD:64:CE:B6:40",
  // F-Droid
  "D5:8D:94:B4:59:C3:B1:91:F8:1B:87:45:89:59:2D:E5:10:CC:34:6C:DF:17:3C:41:40:3F:57:00:54:A2:71:3D",
];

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
