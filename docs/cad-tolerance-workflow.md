# CAD geometry to tolerance analysis

In **CAD Workspace**, finish the sketch you want to analyze. Select it in the Model Browser and choose **Tools → Analyze Selected Sketch**. T360 sends the committed native geometry and synchronized annotations for that sketch to the API. **Tolerance analysis** opens the CAD tab with the feature selections, analysis parameters and results. The **Manual stack** tab keeps its own inputs and results.

Select the appropriate measurement rows, give them component names, enter missing upper/lower tolerance magnitudes and set signed coefficients. The program builds the relationship automatically from those rows: `+1` adds a measurement and `−1` subtracts it. No typed formula or routine specification/relationship approval checkbox is required. Clicking **Calculate tolerances** submits the displayed signed combination. If nothing is selected, it selects all valid, nonremoved length features with both tolerance bounds supplied; unselected features with missing tolerances are excluded. **Select all features with tolerances** makes that selection visible before calculation. This is a sum of measurements, not automatic inference of assembly contacts, gaps or coefficient signs from CAD geometry. Multiple dimensions of the same geometry may represent different measurements; choose the intended rows to avoid counting alternatives together.

A deliberately selected row with missing/invalid bounds blocks calculation and is named in the error. Changed source measurements and drawing text overrides still require the conditional review checkbox; stale drawing revisions still require refresh.
Click **Calculate tolerances** for worst-case bounds. To also run Monte Carlo and RSS, explicitly accept independent uniform deviations within the entered bounds. RSS is a tolerance index, centered on the uniform mean for asymmetric tolerances, not a Gaussian confidence interval. No distribution or correlation is inferred. The existing seeded NumPy engine is reused. Export includes input feature mapping, tolerances, coefficients, source references, drawing ID/revision, assumptions and full results.

Entities on the **Geometry** layer contribute tolerance features. Linked dimensions contribute when every referenced entity belongs to Geometry. Moving a figure to another layer removes its analysis source on refresh and blocks calculations using the old reference. The sketch remains editable in CAD Workspace.

## Supported measurements

| Native / DXF source | Measurements |
|---|---|
| LINE | Endpoint distance |
| CIRCLE | Radius and diameter, offered as separate measurement choices |
| ARC | Radius; zero-sweep arcs are flagged as ambiguous |
| LWPOLYLINE and 2D POLYLINE | Straight path length; closed perimeter and axis-aligned bounding width/height |
| INSERT | Recursively flattened supported XY geometry with ezdxf transforms, inherited layers and stable insert/child handle paths |
| DIMENSION | Linked horizontal, vertical, aligned, radius, diameter and two-line angular annotations |

Polyline analysis checks degeneracy and crossings with a bounded pairwise check (up to 500 vertices). Larger or invalid polylines are flagged and excluded from stacks. Bounding width/height are measurements, not a recognition of a rectangle or an assembly constraint. Angular dimensions remain visible but cannot enter the signed 1D length stack.

Blocks are flattened into editable native geometry. Arrays, nesting beyond eight levels, non-XY geometry, nonuniformly transformed circles/arcs that become ellipses, bulges, widths and block dimension associativity are unsupported and reported. The bounded DXF worker limits expanded entities and processing time. Unsupported source content is not preserved on export; retain the original DXF.

## Dimensions and tolerances

Geometry measurements start with **missing** tolerances. Neither a circle nor an auto-generated dimension supplies a manufacturing specification. Supported annotations carry their explicit asymmetric tolerances and source IDs. External DXF dimension reference/style validation continues to use the annotation importer; ambiguous definitions are reported and excluded. The `ASME Y14.5` layer is an application convention, not proof of standards compliance.

Displayed text overrides are preserved separately from independently recomputed nominal values. Any override requires review, even if its text appears numerically consistent. Override text is never parsed into an authoritative nominal or tolerance. Invalid/missing annotation references are flagged or reported. No GD&T, datums, surface finish, correlations or manufacturing specifications are inferred.

## Persistence, units and revisions

The CAD document store owns geometry. `CadDraftService` keeps the analysis draft and its drawing ID and revision in the current account and project tab scope. Source sketches, tolerances and results survive navigation within that tab. Save the project and use **Tolerance studies** in Projects to keep a reproducible server snapshot across reloads.

Sketches have stable IDs and advance their revisions when committed content changes. The analysis keeps its source when the active CAD sketch changes. An explicit **Analyze Selected Sketch** opens that sketch's analysis draft. DXF import creates a separate sketch with its own analysis references.

**Refresh source sketch** re-extracts measurements for the pinned sketch, keeps values keyed by stable feature IDs and flags deleted sources. Changed geometry requires review of affected rows before calculation. User tolerances survive a nominal change when identity, measurement type, units and the explicit specification still match. Changes to those attributes reset the bounds to their extracted values. Removing or restoring rows changes the analysis draft only.

Source buttons open the referenced sketch and highlight the exact revision when it is available. Refresh a changed source and review its measurements before calculation. Saving a geometry or CAD stack study attaches the saved project revision, document ID, sketch ID and sketch revision to the existing signed mappings or measurement recipe. Previously saved study inputs and results remain available as snapshots.

Measure width and height along the source sketch’s local U and V axes. On XZ these run along world +X and +Z. On YZ they run along +Y and +Z. A circle with a 20 mm diameter supplies the same 20 mm diameter on every plane. The feature signature identifies the local geometry, measurement, specification and units. The viewport projects its witnesses through the source sketch’s frame. Solid extents use world X, Y and Z in millimeters. [Coordinate contract](work-plane-coordinate-system.md)

A CAD stack uses one source sketch. Switching the active CAD sketch keeps the stack pinned to its source. Saving a v3 study validates the submitted sketch, including its plane, against the saved sketch in the selected project. Substituting XZ for a YZ source with the same ID and revision fails validation. Historical studies retain their original inputs and results across project upgrades. [Project validation](../backend/app/accounts/projects.py)

Supported length units are mm, cm, m, in and ft. Pint converts to the selected result units. Assign a unit to an unresolved legacy sketch before analysis. Assignment retains the coordinate numbers. Mixed angular and length stacks and incompatible units are rejected. Converted values must meet the engine's numeric limits.

## API and verification

- `POST /api/v1/analysis/import-drawing`: validated native `Sketch` -> typed measured features and warnings.
- `POST /api/v1/analysis/calculate`: current native snapshot + draft revision + validated feature mappings + automatic signed relationship -> typed result and source trace.

Calculation requests still use a single native sketch. The server re-extracts the supplied sketch and checks source signatures, revision, units, geometry, bounds and mappings. Automatic mode derives its relationship from validated terms. The existing Projects API accepts saved study snapshots after checking their exact source. Structured engineering errors use HTTP 422 with `detail.code` and `detail.message`. Pydantic reports schema errors in the validation detail array.

`tests/fixtures/cad-clearance.dxf` is an actual ASCII DXF containing **synthetic acceptance dimensions**: Housing +20.00 ±0.12 mm, Shaft −10.00 ±0.05 mm, Spacer −9.80 ±0.08 mm, plus independent circle, arc, profile and block geometry. It is deliberately constructed for this test, not dimensions extracted from an unrelated production drawing. End-to-end tests import the file through the HTTP API and verify nominal +0.20 mm, worst-case [−0.05, +0.45] mm and RSS index √(0.12²+0.05²+0.08²) ≈0.15395 mm under the documented independent uniform model (standard deviation RSS/√3).

Run the backend and frontend suites with the documented commands. The tests cover pinned sources, stale references, fixture measurements, units, specifications and highlighted report links. Chromium checks native viewport editing and exact solid results. Independent external CAD viewer validation remains outside this run. [Verification commands](../README.md#verify)

## Visual results in the CAD tab

After **Calculate tolerances**, the CAD tab shows nominal and worst-case minimum/maximum cards, plus aligned interval charts against the specification band in the selected result units. A vertical marker identifies the nominal stack. With the explicit independent uniform assumptions enabled, it also shows RSS as a tolerance index, the central 95% Monte Carlo sample interval, simulated yield and a histogram with numeric bin tooltips, sample count and seed. Worst-case-only calculations show no simulated results. Changing CAD inputs invalidates these charts. Switching to the manual tab and back restores the saved CAD result.
