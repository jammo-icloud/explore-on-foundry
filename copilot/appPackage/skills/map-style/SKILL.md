---
name: map-style
description: Change how an Explore map looks, and save a look to use again. Use when the user asks to recolor, resize or restyle what is on a map (earthquakes, wells, survey lines, seismic sections, areas, surfaces, faults), to color or size by magnitude, depth or date, to use an icon or symbol, to change the background map or satellite tiles, to hide or show layers, labels or the legend, or to save, list, export, import or delete a map style.
metadata:
  owner: explore-on-foundry
  version: "1"
---

# Style a map

A map style is a small piece of JSON. Turn what the user asks for into one and pass it to `show_map` as `style_changes`, with the same place, dates and other arguments as the map they are looking at. Put in only what they asked to change.

## What can be set

| They say | You send |
|---|---|
| "Make the earthquakes blue" | `{"earthquake":{"color":"#1f6feb"}}` |
| "Color them by magnitude, light to dark" | `{"earthquake":{"color":{"by":"magnitude"}}}` |
| "Yellow at M2, red at M5" | `{"earthquake":{"color":{"by":"magnitude","stops":[[2,"#ffe066"],[5,"#d00000"]]}}}` |
| "Gradient from #440000 to #AA0040 for magnitude" | `{"earthquake":{"color":{"by":"magnitude","stops":[[2,"#440000"],[5,"#AA0040"]]}}}` |
| "Use radius for depth" | `{"earthquake":{"size":{"by":"depth_km"}}}` |
| "Shallow ones bigger" | `{"earthquake":{"size":{"by":"depth_km","stops":[[0,16],[12,4]]}}}` |
| "Use the square-dashed-plus icon for wells" | `{"well":{"icon":"square-dashed-plus"}}` |
| "Red for where the seismic in reports was shot" | `{"section":{"color":"#ff0000"},"survey_line":{"color":"#ff0000"}}` |
| "Satellite background, no legend" | `{"map":{"background":"satellite","legend":"off"}}` |
| "Hide the areas" | `{"map":{"hide":["area"]}}` |
| "Put the wells' color and icon back" | `{"well":{"color":null,"icon":null}}` |

There are three groups:

1. **Each kind of thing:** color, size, icon, opacity, line width, labels.
2. **The background map (tiles) and layers:** road, dark, satellite, satellite with roads, or none; which kinds are hidden at first.
3. **The map itself:** legend place or off, light or dark, how much depth is exaggerated.

Every field, value, icon and default is in [the style file reference](references/style-file.md). Read it before using an icon or a field that isn't above.

## How to work

- Write colors as `#RRGGBB`. For a color word, choose a sensible shade.
- If they give a gradient without values, use stops that fit the data: M2 to M5, or 0 to 12 km. If they ask for a gradient and give no colors, leave out `stops`.
- To change a styled map again, start from the style in `show_map`'s last reply, add the change, and send it all.
- If `show_map` refuses a value, it names the allowed ones. Correct it and try once more. Don't swap in something else without saying so.
- **Confirm in one line** what changed, and pass on what the reply says about the look. Example: "Earthquakes are now blue by magnitude, with radius showing depth; 14 have no measured depth and are dashed rings."

## Saving

- **Keep a look:** `save_map_style` with a name and the style from `show_map`'s reply. It is private to the user.
- **Use it again:** `show_map` with `style` set to its name. `style_changes` can go on top.
- **Share or back up:** `list_map_styles` with a name gives the file. Show it in a code block. Someone else can paste it and ask you to save it.
- `seismic-review` is ready-made: blue earthquakes by magnitude, radius by depth, square icons for wells, red survey lines and sections.

## What can't be set

Say so plainly, and offer the nearest thing above:

- the map engine (2D or 3D): whoever runs the install chooses it;
- other tile servers, web addresses or uploaded icons;
- drawing on the map;
- how reports look;
- the default for everyone: that is in the company's profile, which an administrator changes.

A guessed or missing depth or magnitude is always drawn differently from a known one. That can't be turned off.
