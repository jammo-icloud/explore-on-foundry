# The style file

Every field is optional. What is left out keeps its usual look. `null` puts a field back to the built-in look.

## Kinds of thing

| Kind | What it is | Can have |
|---|---|---|
| `well` | Disposal wells, and wells in the subsurface files | `color`, `shut_in_color`, `size`, `icon`, `opacity`, `labels` |
| `earthquake` | | `color`, `size`, `icon`, `opacity`, `labels` |
| `survey_line` | Where seismic was shot | `color`, `width`, `opacity`, `labels` |
| `section` | The stretch of a line that a picture in a report shows | the same |
| `area` | | the same |
| `surface`, `fault` | From a 3D model | the same |

## Fields

| Field | Value |
|---|---|
| `color` | `#RRGGBB`. Or a gradient: `{"by": ..., "stops": [[value, color], ...]}` |
| `shut_in_color` | `#RRGGBB`, for wells not injecting. Left out, they stay gray, so they can be told from working ones |
| `size` | Radius in pixels, 1 to 40. Or `{"by": ..., "stops": [[value, radius], ...]}` |
| `icon` | A name from the list below |
| `opacity` | 0.05 (barely there) to 1 (solid). A section's picture underground stays solid |
| `width` | Line width in pixels, 1 to 20. On a flat map, a surface's outline |
| `labels` | `true` or `false`. A name with no room is left out |

## Following a value

`by` names the value. `stops` are 2 to 12 pairs, the lowest value first. Between stops it changes evenly; past the ends it stays the same. Leave `stops` out to get the usual ones.

| `by` | Means | Color of | Size of | Usual color stops | Usual sizes |
|---|---|---|---|---|---|
| `magnitude` | | earthquake | earthquake | 2 light blue to 5 dark blue | M1: 3, M3: 8, M5: 18 |
| `depth_km` | Kilometres below sea level | earthquake, surface, fault | earthquake | 0 yellow to 12 purple | 0 km: 4, 12 km: 16 |
| `days_ago` | Days before the map's last day | earthquake | | 0 red to 365 pale yellow | |
| `bbl_per_day` | Injection in the time window | | well | | 0: 3, 5,000: 7, 20,000: 13, 40,000: 18 |

To turn a size round, give the largest first: `{"by":"depth_km","stops":[[0,16],[12,4]]}`.

## Icons

- `dot` is a plain filled circle. It shows a gradient or a size best.
- Ours: `disposal-well`, `derrick`, `burst`.
- From Lucide: `square-dashed-plus`, `circle`, `circle-dot`, `square`, `triangle`, `diamond`, `hexagon`, `star`, `plus`, `x`, `map-pin`, `flag`, `crosshair`, `target`, `droplet`, `flame`, `zap`, `activity`, `waves`, `drill`, `anchor`, `radio-tower`.

An icon needs a radius of about 8 to be readable. Wells given an icon and no size are all drawn at 9, so size no longer shows injection.

## The map

| Field of `map` | Values |
|---|---|
| `background` | `auto` (road, or dark in a dark chat), `road`, `dark`, `satellite`, `satellite-roads`, `none` |
| `theme` | `auto` (as the chat), `light`, `dark` |
| `legend` | `auto`, `bottom-left`, `bottom-right`, `top-left`, `top-right`, `below`, `off` |
| `hide` | A list of kinds hidden at first, such as `["area","section"]`. `[]` shows all. The user can switch each on and off in the legend |
| `depth_exaggeration` | 1 (true depth) to 50. Only a 3D map shows it |

## A whole file

This is the ready-made style `seismic-review`. `map_style` is the file's version and is always 1.

```json
{
  "map_style": 1,
  "name": "seismic-review",
  "well": { "color": "#1d232b", "shut_in_color": "#8a8f98", "icon": "square-dashed-plus", "size": 9 },
  "earthquake": {
    "icon": "dot",
    "color": { "by": "magnitude", "stops": [[2, "#9ecae1"], [3, "#4292c6"], [4, "#08519c"], [5, "#08306b"]] },
    "size": { "by": "depth_km", "stops": [[0, 4], [12, 16]] },
    "opacity": 0.85
  },
  "survey_line": { "color": "#ff0000" },
  "section": { "color": "#ff0000" },
  "map": { "background": "auto", "legend": "auto" }
}
```
