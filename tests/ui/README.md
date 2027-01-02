# UI tests

The whole app in real browsers, driven the way a reader does: an iPhone in
WebKit (the closest a desktop gets to the iOS app's web view) and a desktop
Chromium. They exist to catch one part of the screen breaking another, which
the unit tests in `scripts/tests` cannot see.

```
npx playwright install webkit chromium   # once per machine
npm run test:ui                          # all specs, both browsers
npx playwright test radar-menu --project=iphone   # one file, one browser
npx playwright show-report               # the last run, with traces of failures
```

CI runs all of them (`.github/workflows/ui-tests.yml`), so there is no need to
before a push. On develop they run beside the deploy to next, and a failure is
a notice; on main, nothing is deployed to production until they pass. A failed
job keeps its report, with traces, as an artifact for a week:

```
gh run download <run id> --name ui-report-iphone-1 --dir /tmp/ui-report
npx playwright show-report /tmp/ui-report
```

## Offline, on a recorded clock

A run never reaches a backend. `test.ts` gives every spec a page that:

- answers the backend's requests (`/v3`, `/cells`, `/storms`, `/sweeps`, `/sections`,
  `/mesocyclones`, `/lightning_cache`, `/stations`, `/geocoding`, see `offline.ts`) from
  `fixtures/api/*.json`, keyed by method and path (the query is ignored);
  a binary answer is kept as `base64`, the bytes as the browser has them
  once it has unwrapped the gzip;
- answers `/sections` from `fixtures/api/GET_sections.json`, written by hand
  until staging serves the route: a real section, 40 km through showers
  in Brittany seen by two radars, taken from the backend on 2026-11-19. Every
  line drawn gets it, as the query is ignored. An archive
  keeps none, so a re-recording carries it over as it is;
- answers `/storms/groups` from the recorded systems, whose outlines are
  stand-ins: an archive keeps none (`groupsThen` in `pinned.ts`).
  `storm-groups.spec.ts` serves the shape of a backend without the route, or
  without ratings, itself;
- answers `/storms/{id}`, which the app asks for no storm while it is
  recorded, from the recorded `/storms` listing: each storm's own list copy,
  with no history (`storms.ts`). A KONRAD3D cell is rare in a recording, so
  the specs about one serve a pair kept from 2026-10-11
  (`fixtures/konrad3d/tracks.json`), moved onto the recording's clock;
- answers `/sweeps` from every view's listing, merged (`record.ts`), cut to
  each lowest tilt's newest sweep for `brief=true` (`briefSweeps`), with
  each site's `rhohv`, `zdr`, `shear` and `divergence` made where the
  backend had none that day (`sweepsThen` in `pinned.ts`); the objects
  themselves are Borkum's real ones (`fixtures/sweeps`). And it answers
  every station's `/stations/{station}/observations` from München-Stadt's
  day (`fixtures/api/GET_stations_station_observations.json`);
- answers `/stations/cloud-bases` from
  `fixtures/api/GET_stations_cloud_bases.json`, eighteen places round Fulda as
  a backend gave them on 24 December 2026: the recorded day has none;
- answers the echo tops and VIL (`/v3/radar/echotop18`, `echotop45`,
  `echotop50`, `vil`) with the 404 a backend gives before their first frame,
  written by hand until a recording has them; `column-products.spec.ts`
  stands frames in for them itself;
- answers the reflectivity at each height (`/v3/radar/cappi2km`,
  `cappi3km`, `cappi5km`, `cappi8km`) with next's own frames of 2026-12-03,
  moved onto the recording's clock and onto the recorded column maximum's
  cycle, since the pinned day is older than the heights: a re-recording
  carries them over. `cappi.spec.ts` stands frames in for them itself;
- answers the United States' composite and column products
  (`/v3/radar/us`, `us/colmax`, `us/echotop18`, `us/vil`) with a 404,
  written by hand: the recording is from before a backend served them, and
  a page that finds none draws Europe alone;
- answers `/v3/rain/totals` with a 404, written by hand: the recorded day has
  no totals, and the layer then draws none;
- answers the precipitation types (`/v3/radar/classification`) with the 404
  a backend gives before their first frame, written by hand: a flight asks
  for them for what falls on its glass, and with none goes by the echo
  alone. `precip-types.spec.ts` answers them itself;
- answers `/v3/status` from `fixtures/api/GET_v3_status.json`, written by
  hand: every component `ok` for the recorded views, its times the
  recording's. `status.spec.ts` serves its own variants;
- answers `/v3/lightning/flashes/layer` with two flashes and a tile set,
  written by hand (`flashes.spec.ts`); it is asked for only once they are on;
- draws every map tile blank: radar, value tiles and the basemap; a value
  tile is a 512-pixel greyscale PNG of zeros, which decodes as a real one does;
- connects the socket to a stand-in that confirms the namespace asked for
  and stays quiet; `liveEvent` (`offline.ts`) sends the page an event over
  it, and `cutSocket` cuts it and refuses it from then on, for what the map
  does without it;
- starts its clock at `fixtures/recording.json`'s `recordedAt` and lets it
  run on, so "now", the live frame and "3–8 min ago" are the recording's;
- refuses anything else that would leave the machine, and fails the test
  naming the request.

So the same commit always gives the same result, whatever the weather or the
state of next.

## Re-recording

When the app starts asking for something new, or an answer's shape changes,
the failing test names the request. Then:

```
npm run test:ui:record   # from next, the dev server's default backend
```

The recording is never of the live map. `record.ts` opens every view in its
`VIEWS` as a link into one past window, on a phone and a desktop:
2026-11-25, 14:00 to 16:00 UTC, with thunderstorms from Provence to Corsica
(`from=20261125T1400Z&to=20261125T1600Z`, `src/lib/deepLink.ts`). The tests'
clock stands just after the window's end, and `pinned.ts` turns the window's
answers into what the live map would have been answered then:

- the timeline's observations, each network's newest frame, the storms (one
  still seen then is active again, at the place its path had got to), their
  systems, volumes, sweeps and strikes, the weather stations and the snow
  are the window's;
- what no archive keeps is carried over from the fixtures there are, moved
  onto the clock: the forecasts, the status, the newest column maxima, the
  motion arrows, the mesocyclones (none), and the 404s of the products not
  made then. These are older than the window, and their weather is not its.

The window does not change, so recording again gives the same again but for
tile ids and anything the backend has since made anew. Review the diff before
committing it: it is test data from then on. A spec that opens a new view adds it to
`VIEWS`, and a new endpoint also needs its path in `offline.ts`'s `API_PATHS`
and, if an archive answers it, its line in `record.ts`. To record another
day, change `WINDOW` in `pinned.ts`, and the storms the storm specs name by
the end of their id.

## Writing a spec

- Import `test` and `expect` from `./test`, not from `@playwright/test`:
  that is what makes the page offline.
- Start from `openRadar(page)` (`app.ts`), which also waits for the tray to
  finish flying in. A drag measured mid-flight lands on whatever slid under it.
- Find things the way a reader does: by role and name
  (`getByRole("button", { name: "Back to now" })`), and add to `app.ts` what
  more than one spec needs.
- Assert what broke, not how it looks: that a dialog stays open, that two
  boxes do not overlap (`overlaps`), that a line and a needle share an x.
  Screenshots are a last resort; the map under the chrome is blank anyway.
- Phone-only behaviour: `test.skip(({ isMobile }) => !isMobile, "…")`.
- What the page tells the iOS app: `native-bridge.spec.ts` stands in a
  recording `window.webkit.messageHandlers` and loads `/ios.html`.
- A spec for a fixed bug should fail on the code before the fix. Check that
  once, by putting the old code back for a run.

## Desktop 3D coverage

### Meteoair links and loading

- A flight link shows “Finding the storms” and opens the outside view without
  the landing page or plan. The flight starts at the linked coordinates,
  heading and altitude without aiming at a storm. The link stays intact until
  Escape and Enter end the flight. The plan then offers Share and the address
  keeps only the original map view.
- Before planning, the page labels the tech demo, omits the mobile data
  warning and requests neither the A320 nor flight music. The plan offers
  music controls and may load the preview aircraft, but defers the flight
  tracks. The Take off button shows no percentage before loading. If the aircraft
  is still loading, a progress dialog precedes the deck.

### Storm inspection in flight

- Over Provence, pressing `I` twice selects X-ray and then Cut open. Press
  `.` to turn the cut 10° and `]` three times to move it three kilometres.
  Opening the shared moment restores Cut open on the same storm
  (coordinates within 0.0005°), the facing to a tenth of a degree
  and the displayed +3.0 km depth.
- Beams start absent. Inspecting a storm shows multiple reporting radars
  with nonempty, trimmed names. At least one label is visible and every
  visible label matches a reporting radar. The Radar beams switch starts on. Switching
  it off hides beams and saves the preference. Switching it back on restores
  them. Cycling out of inspection removes both beams and labels.

### Flying from Studio

- With Glow selected, Fly replaces Studio with a plan bearing the navigation
  warning. The camera is still grounded. Cancel returns to Studio. Taking off
  hides Studio and its timeline, keeps the launch coordinates in the URL and
  frees the camera near the horizon (75–105°, maximum 180°) with all map
  gestures and keyboard navigation disabled.
- Holding W increases the throttle. V cycles through cockpit, clean and
  outside views. The aircraft layer is present and dragging in the cockpit
  turns the view by more than 10°. T toggles the weather profile. K adds
  no Studio keyframe.
- Escape asks to end the flight. Escape again resumes it. Confirming with
  Enter restores the panel, timeline, Glow and map controls, removes the
  aircraft and grounds the camera with zero roll and an 89° pitch limit.

### Studio maps and sections

- Studio starts with satellite imagery over a map using another basemap.
  Selecting OpenStreetMap changes the active layer and saves Studio’s choice
  while the map keeps its system preference. Closing restores the map’s layer.
- An upright plane faces 180° and has a handle. A level plane at 4 km has
  none. The third plane is selected and fills the last slot. Each plane can
  be removed. Removing the selected plane frees a slot. Selecting a row
  and removing a different plane keeps that row selected. Opening the
  updated link in a fresh browser context restores Studio with the two
  surviving planes in order and one handle.
