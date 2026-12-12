# Córdoba data pack

`cordoba-data.json` describes the Guadalquivir riverside in Córdoba between
the Puente Romano and the Puente de Miraflores. It was prepared from
OpenStreetMap and the IGN terrain model. It is one line of JSON, about
140 KB: do not read it whole. Look at it with small scripts (`node -e`,
`python3 -c`, `jq` if installed) and load it in the page.

## Frame

- Metres. `x` points east, `z` points south, so north is `-z`, as in three.js
  with `y` up. Heights (`y`) are metres above sea level.
- The origin is the middle of the Puente Romano.
- A polygon or line is a flat list `[x0, z0, x1, z1, ...]`. A polygon is
  `{"outer": [...], "holes": [[...], ...]}`, not closed (the last point is not
  repeated).
- `about.region` is `[minX, minZ, maxX, maxZ]`: everything in the pack lies
  inside it.

## Keys

- `about`: place, frame, origin in WGS84 and UTM, sources and licences.
- `route`: the lap as a closed polyline along the real streets, driven
  anticlockwise seen from above: Puerta del Puente, south over the Puente
  Romano, east on the south bank, north over the Puente de Miraflores, west on
  the north bank. `points`, `length_m`.
- `river`: `water_level_m` and `polygons` of open water. The holes are
  islands.
- `islands`: river islands and banks with reeds and scrub: `kind`, `name`,
  `polygons`.
- `bridges`: `name`, `built`, `deck_outline` (polygon, outer ring only),
  `axis` `[xNorth, zNorth, xSouth, zSouth]` from the north end to the south
  end, `outline_length_m`, `deck_width_m`.
- `monuments`: `name`, `kind`, `center` `[x, z]`, `footprint` (polygons),
  `levels` (or null) and a short `description` of how it looks.
- `buildings.items`: `[outline, height]`; height in metres, or null when the
  source has none.
- `vegetation`: `trees.items` `[x, z, palm]` with palm 1 or 0, `tree_rows`
  (lines), `areas` (parks, grass, woods: `kind`, `name`, `polygons`).
- `terrain`: bare-earth elevation every `step_m` metres: `heights[row][col]`
  at `x = x0 + col * step_m`, `z = z0 + row * step_m`. Bridges are not in it.

## Credit

Data © OpenStreetMap contributors (ODbL 1.0) and © Instituto Geográfico
Nacional de España (MDT05, CC BY 4.0).
