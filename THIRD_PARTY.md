# Third-party code

This project has **no runtime npm dependencies**. Two pieces of third-party code are vendored so the app runs offline with no build step:

| Asset | Version | License | Source | Used for |
| --- | --- | --- | --- | --- |
| `web/vendor/g6.min.js` | AntV G6 5.1.1 | MIT | https://github.com/antvis/G6 | Knowledge-graph rendering: layouts, interactions, minimap, tooltip, context menu |
| `web/icons.js`, `web/tokens.css` | — | MIT | Multica desktop `@multica/ui` (glyph geometry and design tokens) | Icon set and design tokens |

The G6 license text is kept at `web/vendor/G6-LICENSE.txt`.

## Why G6

The graph needs layouts (radial / force / grid / circular / combo), node and edge state styling, neighbour highlighting, drag-to-pin, label collision handling, a minimap, rich tooltips and a context menu. G6 ships all of those in one UMD file, so the alternative — Cytoscape plus separate layout packages, or Sigma plus graphology plus a layout worker plus hand-written UI plugins — would mean more vendored files and more glue code for the same result.

To update it:

```bash
curl -sL -o /tmp/g6.tgz https://registry.npmjs.org/@antv/g6/-/g6-<version>.tgz
tar xzf /tmp/g6.tgz -C /tmp package/dist/g6.min.js package/LICENSE
cp /tmp/package/dist/g6.min.js web/vendor/g6.min.js
cp /tmp/package/LICENSE web/vendor/G6-LICENSE.txt
```

Then re-run the graph checks in the browser console: switch every view, toggle each filter, expand a group, focus a neighbourhood, export PNG.