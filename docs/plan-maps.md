# One map, several engines

There is one map in Explore. Leaflet, Mapbox and Cesium are three ways to draw it. Anything about what the map says, how it behaves or what it remembers is written once.

```
MapView (server) → scene → frame → renderer → screen
                     │        │
              time window   popup, labels, legend, ruler, scrubber: drawn by the page, over any engine
```

| Part | Where | Decides |
|---|---|---|
| **Scene** | `src/map/scene.ts` | What things there are and where. Every place is WGS 84, with height, accuracy and the system it came from |
| **Style** | `src/map/style.ts` | What a mark means: colour, size, emphasis. The icon set |
| **Look** | `src/map/look.ts` | A map style: reading and checking one, putting several together, and the sums for gradients and sizes |
| **Legend** | `src/map/legend.ts` | The legend's rows and scales, and what the chat is told about the look |
| **Stamp** | `src/map/stamp.ts` | Drawing a styled icon or a dashed ring, so it is the same in every engine |
| **Timeline** | `src/map/timeline.ts` | The window: scrubbing, resizing, playing |
| **Frame** | `src/map/frame.ts` | Exactly which marks to draw now, and what a popup says |
| **Block** | `src/map/block.ts` | The piece of ground under a 3D map: its area, depth, grid and depth lines |
| **Page** | `widget/src/core/` | Selection, popup, labels, legend, scrubber, background tiles, tokens, falling back |
| **Host** | `widget/src/hosts/` | Where the data comes from: a chat today, a report file next |
| **Renderer** | `widget/src/renderers/<engine>/` | Drawing marks, and saying where they are on screen. Nothing else |

All but the last three are pure, so reports on the server use them too.

## What may differ between engines

- **Shape.** Each renderer has a `SymbolBook`: a circle, icon, column or sphere for each kind of thing. The legend is drawn from the same book, so it can't disagree with the map.
- **Drawing.** How a mark, a well path or a depth is put on screen, and how the camera moves.

What a renderer may not do: popups, labels, a clock, colours, fetching data, tokens, or converting coordinates. `test/map-core.test.ts` fails if one does, or if an engine is imported anywhere else.

**A renderer is finished** when `ENGINE=<name> npx vite` in `widget/` and `/check.html` say `passed`. It is the same check for every engine.

**An engine's own token** (Mapbox) reaches it as `stage.token`. The page renews it, as it does the background map's.

**If the contract lacks something, change the contract,** in its own commit, for every engine. Don't work around it inside a renderer.

## Showing the ground

An engine that draws depth (`deep: true`) shows where the ground is, so wells and earthquakes don't seem to float:

- **A block of ground**, drawn by the engine: a green sheet with a grid, a firm edge, and earth-coloured sides with a line at each depth. It covers everything in the scene, so it stays still while time plays. It can't be clicked.
- **A depth ruler** down the corner furthest right in view, and **a line from the picked earthquake up to the ground.** The page draws both, from `locate()`, so they are the same over any engine.
- **No exaggeration.** Depth and distance have the same scale. A wide area gives a thin block.
- **No block when nothing has a depth.** If the map had to use sea level, the ruler says "Sea level" and not "Ground".
- **Cesium only, for now.** Mapbox's own layers can't draw below ground, so it stays flat, like Leaflet.

## Lines, areas and sections

- **The scene holds them, as it does wells:** a survey line, an area, and a section, which is a report's picture with the line it runs along and its top and bottom depths.
- **Every engine draws the flat parts.** Cesium also hangs the section's picture underground. The others show where it runs.
- **Pictures come separately,** through the app-only tool `map_picture`, so the map's own data stays small. A map hangs at most 12.
- **Surfaces and faults** from a 3D model work the same way: the scene holds the outline and depths, and the mesh comes through `map_mesh`. At most 8 on a map. The core works out the light and the colour (`src/map/skin.ts`), so every engine would show the same shape. Each has a button, since one covers another. Flat maps show the area covered.
- **A click on a surface gives its depth there,** and that of the others shown at the same spot.
- **Depth is exaggerated for wide areas.** The scene works out how much, the map says it, and a button shows true depth.
- **The block says which way to look first,** so that no section is seen edge on.

## Map styles

A map style says how a map looks: a small JSON file, such as [seismic-review.json](../profiles/map-styles/seismic-review.json). Every field is optional. With no style, the marks are the ones we always drew (`test/map-look.test.ts` compares them with a copy made before styles existed). The fields, icons and defaults are in [the Copilot skill's reference](../copilot/appPackage/skills/map-style/references/style-file.md).

- **Layers, field by field:** built in, then the company's (`map_style` in its profile), then a saved or ready-made style, then what was asked for now. `null` puts a field back to the built-in look.
- **In `show_map`:** `style` is a name and `style_changes` is JSON text in the same form as the file. A wrong value is refused, with the allowed ones. It never falls back quietly.
- **Saved styles** are private to the person, in the table `mapstyles`, at most 50 each. `list_map_styles` with a name gives the file, and `save_map_style` takes one back, so that is export and import. A map already shown keeps its look if the saved style is changed or deleted.
- **The legend is made from the style in force,** with a scale for each gradient or size. Each kind on the map is a button that shows or hides it. With the legend off, a small button still opens it.
- **Doubt always shows.** A depth that was probably set, or a value nobody knows, is a dashed ring, and a style can't turn that off. The tool's reply says what the look hides or makes hard to tell: size that no longer means magnitude, layers hidden, colors too close.
- **Icons** are 22 paths copied from Lucide ([notices](../THIRD-PARTY-NOTICES.md)) and a few of ours. To add one, put its path in `src/map/icons.ts`.

**Why not the W3C design tokens format?** It names fixed values, such as one color. It has no way to say "color follows magnitude, from 2 to 5", which is most of what a map style is. That would all sit in its `$extensions`, where other tools ignore it, and the file would be longer. If a company has brand colors as tokens, copy the hex values in.

**Not done:**

- **Satellite tiles have not been tried with a real Azure Maps account,** only with stand-in tiles. Nor has the credit line they need, which comes from Azure Maps.
- **Mapbox** uses its own backgrounds, so it has no satellite. The reply says so.
- **Gradients by date** count back from the map's last day. There are no fixed dates.
- **Not in a style:** the engine, other tile servers, uploaded icons, drawing, how reports look, and how solid a section's picture is.

## Positions

- **Converted once, on the server** (`src/core/geo.ts`), before a scene exists. A renderer sees longitude, latitude and height, never another system.
- **What can't be converted isn't drawn.** It is counted and explained, as today.
- **One level for every depth.** Wells are measured from the ground and earthquakes from sea level, about 1 km apart in West Texas. The scene puts both on the ground (`Position.z`), using a saved grid of ground heights (`data/ground.json`). Where a height is missing, the whole map uses sea level and says so. An engine draws `z` and converts nothing.
- **The ground grid covers the earthquake region** (29 to 35 N, 107 to 99 W) at about 2 km, from USGS (`scripts/fetch-ground.mjs`). A sharp peak reads too low. Another region needs its own grid; Otway has none.
- **A depth nobody measured is drawn hollow** and its popup says so (`src/lib/depths.ts`). In the copy of 28 December 2026 that is 12% of earthquakes, all at exactly 6.0999 km.
- **"From sea level" is an assumption for Texas events.** USGS doesn't state it for each one. We found it in a search extract of a 2025 study and haven't read the study.
- **Accuracy travels with the place,** so a map can show doubt and a popup can say it.
- **Today:** WGS 84, GDA2020, GDA94 and NAD83, which agree within a few metres.
- **Next, in the core and not in a renderer:** UTM, MGA and State Plane grids; NAD27, AGD66 and AGD84, which are off by 100 to 200 m and need published shift grids; depths along a well turned into positions using its survey; and Texas survey-line distances.

## Choosing an engine

An install picks one with `MAP_ENGINE`. Each engine is its own page, because one page with all three would make everyone load Cesium. Leaflet is in every page, and takes over if the chosen engine can't start.

## Reports

- **A map in Word, PDF or Markdown** is a picture of the same frame over background tiles.
- **HTML** has that picture, and the live map replaces it where scripts can run. OneDrive's preview is reported not to run them, so the picture has to stand on its own.
- **A report file never holds a map token.** Tokens last 30 minutes and a file is forwarded, so any background it needs is inside the file.
- **The background is USGS's** (`REPORT_BACKGROUND=usgs`, the default; `none` gives a grid). It covers the US only, and USGS sees which area each report shows. Azure Maps' terms bar saving its tiles, and Mapbox's and Cesium ion's restrict it too. See [map-providers.md](map-providers.md).
- **"Open in Explore"** is under the map in every format, for the map a report can't hold. It opens Copilot (`EXPLORE_URL`) and gives the request to paste, because Microsoft documents no link that opens an agent with a question filled in.

## Not done

- **Mapbox can't be chosen yet.** It has been seen drawing on a Mac with a real public token (2026-12-31): wells, earthquakes, popups, both themes, a narrow page and slow first loads, and `/check.html` passes. Still to do: Copilot, a temporary token from the server and its renewal, a phone, and the questions in [map-providers.md](map-providers.md).
- **Mapbox's satellite pictures** were refused on the account tried (429, with a stated limit of -1). They would suit this desert best, so ask Mapbox. Its outdoors style is solid green here, which hides green wells; the light one is nearly blank.
- Nothing sends well paths yet, so no engine has drawn a real one.

**Known gaps, found while building the engines:**

- **Keyboard:** no engine lets a keyboard user pick a mark, and `#map` has no accessible name. Fix it once, in `core/page.ts`.
- **An engine that never finishes starting** leaves an empty map: `page.ts` sets no time limit on `mount`. If the browser takes WebGL away later, the page logs it but doesn't switch to Leaflet.
- **The "no background map" message** can print over an open popup (`#nomap` sits above `#over`).
- **How sure a depth is** has no figure. A depth nobody measured is marked; one that could be kilometres out isn't.
- **The check page times `draw()`,** not the frame that follows it.
- **How near a click must be** to pick a mark is each engine's own number. It could be shared in `style.ts`.
- **Cesium 1.150** drops the old maths imports we use. The version is pinned; add `@cesium/core` before upgrading.
- **Licence notices:** nobody has confirmed the built Cesium page carries every notice it needs. Settle this before sharing it widely.
- **Not tested:** Windows, slower graphics cards, a real phone.
