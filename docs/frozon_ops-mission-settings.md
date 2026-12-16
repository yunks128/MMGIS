# frozon_ops mission settings

`Missions/frozon_ops_config.json` holds the mission settings for `frozon_ops`:
layers, tools, the OSI SAF class names (`cogColormapLabels`) and the guided tour
questions (AgentChat `demoQueries`).

## Use it

1. In Configure, create a mission named `frozon_ops` with mission folder `frozon`,
   or open the existing one. Uploading **replaces** its current settings, so
   download a copy of those first.
2. On the mission's Home tab, choose the upload configuration option, pick the
   file, and save.

## What it does not include

The file has settings only, no data. The server also needs:

- the STAC collections named in the layer URLs (`frozon-*`) and TiTiler;
- `Missions/frozon/Layers/frozon-*` for the animated drift, wind and current layers;
- the geodatasets `frozons1motion` and `frozonaoi`, and the `lodtiles:is2freeboard`
  point dataset;
- an AI provider for the assistant's written answers.

## Differences from ammos.nasa.gov

- The clock starts on 2026-12-05, which the tour questions rely on. Change `time`
  and the dates in `demoQueries` together.
- OSI SAF Type, Edge and Concentration follow the selected day; Type and Edge show
  class names.
- MODIS True Color uses Aqua, and a MODIS thermal (night) layer is added.
- Areas of Interest reads the geodataset `frozonaoi`. On ammos it reads
  `API:drawn:174`.
- ICESat-2 points read `lodtiles:is2freeboard`.
- Ice Motion Vectors Daily (15 km) is a velocity layer of kind `arrows`: static
  arrows thinned to the zoom and coloured by speed (km/day). On ammos it is a
  vector layer with bearing markers.
