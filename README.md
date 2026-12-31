# Map Snake

The classic snake game, played on real city streets.

**Play: https://sztanko.github.io/map-snake/**

![Map Snake on the streets of Paris](public/preview.jpg)

The snake follows the roads of a real city, gets longer with every meal, and must not bite itself. Eat everything on the map to win: nothing grows back. It obeys one-way streets and goes straight on unless you tell it otherwise.

## How to play

| | Desktop | Touch |
|---|---|---|
| Turn left / right | `←` `→` or `A` `D` | Swipe, or the blue buttons |
| Cancel a turn, go straight | `↑` or `W` | Swipe up |
| Faster / slower | hold `↑` `W` / `↓` `S` | |
| Pause | `Space`, `P` or `Esc` | Pause button |
| Change view: follow, north up, whole map | `C` | Arrow button |
| Zoom | `+` `-` or mouse wheel | |
| Night map, sound | `N`, `M` | In the menu |

- One press takes the first road on that side. Press twice for the second road round, three times for the third.
- If the next junction has no road on that side, the turn waits for one that does. The blue line always shows where the snake will go.
- A roundabout counts as one junction, and you can still change the exit while going round.
- Small roads, tracks and pedestrian streets are open too. At a dead end the snake turns round, and on a road that is the only way in and out it can slip past itself. There is never food in a cul-de-sac.
- Grey streets are closed: roads that only lead off the map, private roads, very short stubs, one-way streets that lead nowhere, and footpaths (except in places like Venice).
- Roads that cross on a bridge or in a tunnel do not touch.

## Cities

Sixteen cities come ready-made. For anywhere else, search for a place or pick a square on the map. The link in the address bar opens the same place for someone else. In places with few roads, footpaths are used too, which is how Venice works.

## How it works

There is no backend.

- `src/osm.ts` turns OpenStreetMap data into a compact, clipped square: roads with widths in metres, buildings, parks, water, trees and labels.
- `src/request.ts` keeps downloads small: it first measures an area, then asks only for the detail that fits.
- `src/graph.ts` builds a directed road graph, handles dead ends and finds the connected part of the city where food may appear.
- `src/game.ts` is the whole game without any rendering.
- `src/mapstyle.ts` draws the city with [MapLibre GL JS](https://maplibre.org/), and `src/overlay.ts` draws the snake on top.

Ready-made cities are static files in `public/cities`. Other places are fetched by your browser from public [Overpass](https://overpass-api.de/) servers, and kept in the browser cache. Place search uses [Photon](https://photon.komoot.io/), and the picker map uses [OpenFreeMap](https://openfreemap.org/). Your searches and chosen places are sent to those services.

A first visit with one ready-made city downloads less than 1 MB. A map of any other place is planned to stay under about 0.45 MB, so very dense or large areas show only their bigger buildings.

Turn restrictions such as "no left turn" are not applied yet. Where OpenStreetMap has no road width, it is estimated from the number of lanes or the type of road.

## Development

Needs Node 24.

```sh
npm install
npm run dev
npm test
npm run bake            # download and rebuild the ready-made cities
npm run bake -- london  # just one
```

To add a city, add it to `src/cities.ts` and bake it. Pushing to `main` publishes the site.

## Credits

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the [ODbL](https://opendatacommons.org/licenses/odbl/). This includes the files in `public/cities`. Icons by [Maki](https://github.com/mapbox/maki) (CC0), typeface [Overpass](https://github.com/RedHatOfficial/Overpass) (OFL). The code is under the [MIT licence](LICENSE).
