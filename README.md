# CPEE Layout

Themable, flexible BPMN auto-layout library. Visualization and editing.
Event-driven. Minimal dependencies (jQuery).

See [THEMES.MD](THEMES.MD) for the guide on building your own theme.

## Installation

```sh
npm install cpee-layout
```

The browser library is wfadaptor.js with wfadaptor.css and the themes in
themes/. It needs jquery and uidash_util.js from uidashjs (both installed as
dependencies), so load jquery, then uidash_util.js, then wfadaptor.js.

## Command line tools

Three tools render a model without a browser: wfadaptor.js runs inside jsdom,
with text measured from AdwaitaSans-Regular.ttf. They need Node.js 22.22 or
newer. In a checkout, install the dependencies first:

```sh
npm install
```

From the npm package they are available as `npx cpee-svgexport`, `npx cpee-svgmetrics`
and `npx cpee-bpmnexport`, or directly by their names after `npm install -g
cpee-layout`.

All take a CPEE model (root `<description>`) or a testset, which contains the
model as a `<description>` in the `http://cpee.org/ns/description/1.0` namespace.
`-` reads it from stdin instead of a file. The preset theme is used by default, `-lr` uses presetlr (left to right).

### cpee-svgexport

```sh
bin/cpee-svgexport [-lr] [-o FILE] [--embed-font] MODEL|TESTSET
```

Writes a standalone SVG, the same as the cockpit's SVG export (`get_svg()` in
wfadaptor.js): the CSS is inlined into style attributes, so no stylesheet is
needed. Text uses the font "Adwaita Sans", which has to be installed where
the SVG is viewed, or embedded with `--embed-font` (about 1.2 MB more).

```sh
bin/cpee-svgexport examples/model.xml > model.svg
bin/cpee-svgexport -lr -o model-lr.svg examples/model.xml
```

Label widths come from the font outlines. Chrome on Linux hints the text and
draws it a little wider, so labels there can lose their last letter.

### cpee-svgmetrics

```sh
bin/cpee-svgmetrics [-lr] [-o FILE] MODEL|TESTSET
```

Writes the layout as pretty-printed JSON (`get_svg_metrics()` in
wfadaptor.js): `pos_matrix[row][col]` holds the placed symbols (`x`, `width`,
`type`, `label`, `eid`, empty cells are `null`), `con_list` the connections
between them as `{"from":{"row":…,"col":…},"to":{"row":…,"col":…}}`. Rows and
columns are 0-indexed. The metrics describe the drawing as it is shown: `x`
and `width` are horizontal, a symbol is drawn `geometry.shift` left of its `x`,
and the symbols of row `r` start at `geometry.top + r * geometry.row`. Symbols
with a shown label have its `label_box` (`x`, `y`, `width`, `height` in svg
coordinates); hidden labels (`hidelabel`) are not in the metrics at all. `lr`
tells the orientation: with `-lr` the layout is mirrored at the diagonal, so the
metrics are too: rows follow the branches and columns the flow.

```sh
bin/cpee-svgmetrics examples/model.xml > model.json
```

### cpee-bpmnexport

```sh
bin/cpee-bpmnexport [-lr] [-o FILE] MODEL|TESTSET
```

Writes the model as BPMN XML with diagram interchange, laid out as drawn:
wfadaptor_build-bpmn2.js converts the metrics (see cpee-svgmetrics), so every symbol and
label is where the SVG has it. In the browser, wfadaptor_build-bpmn2.js provides the same
as `bpmn2_convert(pos_matrix, con_list, lr, geometry)`, which returns the XML.

```sh
bin/cpee-bpmnexport examples/model.xml > model.bpmn
bin/cpee-bpmnexport -lr -o model-lr.bpmn examples/model.xml
```

