# MADD Flight Simulator

A playable React + TypeScript + CesiumJS browser simulator. Choose a worldwide departure by searching for a place, entering `latitude, longitude`, clicking the globe, or choosing a preset. Set altitude (feet MSL), heading and airspeed, then start airborne. The original generic business jet is included locally; no model service or purchase is required.

## Run

Use Node.js 24+, npm and a browser with WebGL2 enabled.

```sh
npm ci
cp .env.example .env.local
npm run dev
```

Open the URL printed by Vite, normally http://localhost:5173. No environment variables are required for the default free mode. The app needs internet for map imagery and place search. If search fails, coordinate input, presets and globe selection still work. If online imagery fails, bundled low-resolution Natural Earth imagery provides an offline globe. WebGL2 is required.

```sh
npm test          # deterministic flight-physics tests
npm run build    # TypeScript check and production bundle
npm run preview  # serve the production build
npm run model    # regenerate the original GLB (Python 3)
```

Deploy `dist/` to any static HTTPS host at the domain root. Cesium workers, assets and the aircraft are copied into the build; never serve with `file://`. Environment values are embedded at build time. Rebuild after changing them.

## Optional photorealistic scenery

| Variable | Purpose |
| --- | --- |
| `VITE_GOOGLE_MAPS_API_KEY` | Google Maps Map Tiles API key for Photorealistic 3D Tiles |
| `VITE_CESIUM_ION_TOKEN` | Cesium ion token for World Terrain; omit to use an ellipsoid |

The default app makes **no Google requests**. To opt in, supply your own Google key, enable the Map Tiles API in your Google Cloud project, configure billing as Google requires, and click **Enable Google 3D**. No Google account, subscription, key or purchase is created by this project. Check Google's current pricing and terms before enabling it; usage can incur charges. Restrict the browser key to the Map Tiles API and your exact HTTPS origins (plus localhost for development). Set quotas and billing alerts in Google Cloud. Browser `VITE_` values are public; never put server credentials in them. The app does not persist or proxy Google tiles. Cesium's visible credit area must remain visible for Google and data-provider attribution.

Google photorealistic 3D coverage varies worldwide. The OpenStreetMap globe remains underneath the tiles, providing fallback outside coverage and after tile errors. Disable Google 3D to stop further tile loading. Optional World Terrain improves clearance in mountainous areas; terrain usage is subject to your Cesium ion plan. With no token, the fallback is a sea-level ellipsoid, **not a global elevation dataset**.

## Aircraft progression

The hangar lists all 11 aircraft. The Cessna 172 is the free starter. Every other aircraft unlocks by lifetime flight hours **or** a one-time purchase; the $24.99 All-Fleet Pass unlocks the current fleet and any aircraft added later. Madd-Flight Pro still only removes the 5-minute trial cap. Admin accounts fly free with every vehicle unlocked. Paid unlock checkout stays disabled until the Worker `STRIPE_PRICE_UNLOCK_*` and `STRIPE_PRICE_ALL_FLEET` vars are set; flight-hour unlocks still work.

## Flying

Click the 3D view after interacting with inputs to focus flight controls.

| Key | Action |
| --- | --- |
| Arrow down / S | Pull nose up (aircraft-relative) |
| Arrow up / W | Push nose down (aircraft-relative) |
| Arrow left / A, Arrow right / D | Roll left / right |
| Q / E | Yaw left / right |
| + (or =) / − | Increase / decrease throttle |
| C | Cycle chase / cockpit / wing / front cameras |
| P | Pause / resume |

Banking produces a coordinated turn. Pitch, roll and rudder inputs rotate around the aircraft’s own axes: pulling up in a bank tightens the turn, and rudder also changes elevation when banked. Lift is simplified into pitch-driven vertical velocity, with speed-dependent stall sink, thrust, quadratic drag, gravity and pitch stabilization. The instrument strip shows airspeed, altitude, vertical speed, throttle and terrain clearance. Cockpit view includes original vector windshield framing, a shaded dashboard, standby gauges, live instruments and a bank-responsive yoke. It is a generic flight deck, not a modeled Learjet interior. Chase, left-wing and front cameras show the detailed jet exterior; select a view from the camera menu or cycle with C.

Departure is immediate using available cached height; background elevation/3D surface sampling then raises altitude to at least 150 m above the reported surface when results arrive near the departure point. In-flight ground contact ends the flight and offers a restart. Ground height is refreshed from loaded Cesium terrain and sampled periodically when World Terrain is enabled. This is a recreational simulator: terrain loading is asynchronous, buildings are not a full collision mesh, and missing elevation data cannot establish safe real-world clearance. It is not suitable for aviation training or navigation.

## Search and operating costs

Explicit place searches use the public OpenStreetMap Nominatim endpoint. No autocomplete or background search is performed. Respect its [usage policy](https://operations.osmfoundation.org/policies/nominatim/), including a maximum of one request per second. Do not use this public service for heavy production traffic. Configure your own compliant geocoder before a commercial/high-traffic launch. OSM standard tiles are likewise subject to their [tile policy](https://operations.osmfoundation.org/policies/tiles/); commercial use of OSM data does not imply unlimited free tile hosting. Do not bulk download tiles. Google data is licensed separately and is not covered by the source/model license.

## Model, licenses and attribution

Aircraft models and their licenses and credits are listed in `public/models/CREDITS.md`.

Application source is MIT licensed. React is MIT; CesiumJS is Apache-2.0; see installed package licenses. Map data © OpenStreetMap contributors, ODbL; imagery/service attribution is displayed by Cesium. Google Photorealistic 3D Tiles and Cesium World Terrain retain their provider licenses and runtime credits.

## Verification

`tests/physics.test.ts` exercises directional motion, control response, terrain impact, stall sink, longitude wrapping, polar numerical stability and frame-time bounds. `tests/model.test.ts` checks the shipped GLB and mesh indices. `npm run build` type-checks Cesium/React integration. Google live imagery requires your own authorized key; automated tests do not call billable services.

### Browser smoke test

With `npm run dev` running in another terminal:

```sh
npx playwright install chromium
npm run test:browser
```

Or use an installed Chromium: `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:browser`. Set `TEST_URL` to test a production preview. The smoke test mocks geocoder results and blocks OSM tile requests to verify offline scenery; it checks map selection, custom departure settings, keyboard flight, camera switching, pause, missing-key handling and viewport overflow. It does not validate live geocoder data or Google coverage. Screenshots are written to ignored `planner.png` and `flight.png`.

## Phone and iPad controls

Touch flight controls appear automatically on touch devices, including iPads. Use the **Touch controls** button to show or hide them on any device. Drag the left stick down to pitch up, up to pitch down, or sideways to roll. Hold the rudder buttons to yaw. Slide the throttle to set engine power. Stick and rudder support simultaneous touches and return to neutral on release, cancellation, or when the app loses focus. Throttle remains where you set it. Use the camera menu and pause button without a keyboard. Portrait and landscape layouts keep instruments clear of the controls.

Run `npm run test:touch` against the development server after installing Playwright Chromium. The test uses touch-enabled Chromium with real multi-touch input at phone portrait, phone landscape, and iPad-sized viewports. Physical iOS Safari hardware has not been tested.

Full 360° rolls are supported in either direction. Hold left/right keyboard or touch-stick roll to continue through inverted flight; release all attitude controls to gently return toward level bank. Elevator and rudder remain relative to the aircraft while inverted. Pitch elevation remains limited to ±65° in this simplified simulator.

### Phone flight view

Phone flight mode defaults to a compact speed/altitude/heading/clearance strip, with extra readings behind **Gauges**. The decorative cockpit dashboard is omitted on phones to leave the scenery visible. Rotate to landscape for the widest view; **Landscape** requests fullscreen and orientation lock where supported. iPhone Safari may require manual rotation. Flight mode locks page scrolling and prevents joystick gestures from panning the page. The planner remains scrollable.

**W** pushes down and **S** pulls up about the aircraft’s own axis. Upright, W lowers the nose; inverted, that same push raises the nose relative to the ground. The arrow-key and touch-stick aircraft-relative mappings are unchanged.

### Landing gear

The Stealth Fighter, Citation and SR-71 landing gear retract: press **G** or tap **GEAR** to raise or lower it. Legs fold into the belly (the fighter's doors then close) over about 1.6 s; retracted gear trims a little drag. The gear starts down on the ground and up when a flight starts more than about 500 ft above the ground, and it is locked down while on the ground. The instrument strip shows three gear lights (green = down, red = moving, dark = up) and the phone strip shows GEAR DN / UP. Descending below about 500 ft with the gear up sounds a warning and shows **GEAR UP**; on a slow, low approach the gear extends automatically. The other aircraft keep G for cycling gauge size: the Cessna 172 has fixed gear, the helicopter has skids, the eVTOL and saucer have fixed pads/legs, and the airliner and shuttle models have no separable gear geometry.

### Arcade speed boost

Choose a departure airspeed up to about **2,300 mph** (2,000 kt); speeds above 480 kt (about 550 mph) automatically enable Boost. During flight press **B** or tap **Boost** to toggle arcade thrust and a higher speed ceiling (about 2,400 mph). Raise throttle to accelerate. Switching Boost off decelerates gradually toward normal jet speeds. This mode is deliberately for fun rather than realistic Learjet performance.

### Units

Speeds, altitudes and vertical speed default to **Imperial** (mph, ft, ft/min). Pick **Aviation** (kt, ft, ft/min) or **Metric** (km/h, m, m/s) under *Units* in the flight planner; the choice is saved in the browser (`maddflight-units`). Values are stored internally in SI / knots-feet and only converted for display, so switching units never drifts a value.

### Saucer controls

W / R / Space go **up**, S / F go **down** (direct vertical motion; on touch screens push the stick up/down or hold the big ▲ UP / ▼ DOWN buttons). A/D bank and turn, Q/E yaw, ↑/↓ push forward/back and +/− (or the FORWARD slider) set cruise speed. **B** is speed warp: Mach 1.2 → Mach 4 → Mach 10 → off (Shift+B straight to Mach 10). **J** (or the Jump button) teleports 1 mile along the direction of travel, including up or down while climbing or descending, never below the terrain; hold to repeat, Shift+J jumps 10 miles.

### Sound

All sound is synthesized with Web Audio (no audio files). It starts on the first tap, click or key press. On iPhone/iPad the page asks for the media ("playback") audio session and plays a silent looping clip on the first tap, so the ring/silent switch does not mute it. If the browser has not allowed audio yet, a **Tap for sound** button appears while flying.

### Enter a Google key in the app

In the planner, select **Enable Google 3D** or **API key**, paste your Map Tiles API key, and choose **Load Google 3D**. This browser-session key requires no rebuild and is not saved to localStorage or the repository. Requests go directly from your browser to Google. The optional build-time `VITE_GOOGLE_MAPS_API_KEY` still supplies a default key; changes to that environment variable require a rebuild. Restrict the key to Map Tiles API and `https://madd-flight-simulator.gladball64.chatgpt.site/*`.
