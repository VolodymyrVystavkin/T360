# T360 CAD workspaces

Open **CAD Workspace** at `/cad` to work in Model. Use **Start 2D Sketch** and choose **XY Plane**, **XZ Plane** or **YZ Plane** in the viewport or the plane picker. The same choices are available under **Origin** in the Model Browser. To revise an existing sketch, select it in the browser and choose **Edit**. The contextual **Sketch** ribbon appears while the Model Browser, Properties panel and solid bodies remain in view.

Selecting a plane starts an aligned orthographic sketch. XY aligns to Top, XZ to Front and YZ to Right. The named choices are available by keyboard when the plane meshes overlap. On an older backend that does not advertise principal-plane authoring, XZ and YZ open camera previews. **Cancel** restores the previous model view.

On compact screens, open **Browser** or **Properties** from the viewport. Each panel scrolls independently. Close the panel to return to the canvas, or press Escape when using a keyboard. Secondary ribbon commands are available by scrolling the ribbon sideways.

- **Finish Sketch** validates the geometry and driving constraints. It rebuilds dependent features before committing the sketch and returning to Model. A failed rebuild identifies the affected feature and sketch while you correct or cancel the edit.
- **Save Sketch** validates and commits the sketch with its current editing state, including valid open geometry, then returns to Model. It also saves the active project. Without a project, the work stays available in the account's current tab.
- **Cancel Sketch** discards the current edit, including imports, constraint solves and undo history from that edit. Leaving the workspace also discards uncommitted sketch changes.

A part supports up to 32 named sketches, 10,000 sketch entities and 30 ordered solid features. Use the Model Browser to select, rename, hide, show or duplicate sketches. The browser shows which features use the selected sketch, and Delete is available for unused sketches. Set part units before adding sketches. **Save Project** writes the complete working part and is available on every Model ribbon tab when a project is open.

The `/sketch` and `/dxf` bookmarks request a sketch entry in the CAD workspace. The `/3d` and `/3d-model` bookmarks open it in Model. From an active project, use **Open sketch** or **Open CAD Workspace** to choose the entry view. Engineering Reports and Dimensions & GD&T link to the referenced sketch. A supported source opens in Sketch with its linked geometry highlighted. With an older backend, an XZ or YZ source opens its plane preview.

Model and Sketch share one Three.js scene and renderer. **Top** selects a world XY orthographic view and keeps the current modeling mode. Starting or editing a sketch aligns the camera to its plane. While sketching, scroll to zoom at the pointer, use **Pan** or a middle-button drag to move the view, and use **Fit** to frame the sketch. Returning to Model restores the previous camera and navigation frame and displays committed sketches on their own planes alongside the solid.

## Sketch and native files

Create or import a drawing in **Sketch**. The editor supports straight lines, construction geometry, polylines, corner and center rectangles, circles, three-point circles, regular polygons and circular arcs. Center-first and start-first arc methods share the same construction math. Arc Length means chord length. **Continue arc** uses the last endpoint of a selected line or the counterclockwise endpoint of a selected arc and takes one ending point. Exact input accepts `x,y`, `@dx,dy` and `@distance<angle`. Length suffixes can be converted into assigned drawing units.

Drag on empty canvas left to right for a selection window and right to left for crossing selection. Shift adds to a window selection. Endpoint, intersection, midpoint, center, origin, quadrant, perpendicular, tangent, nearest and grid snaps use a screen-space capture distance. Grid snap uses the displayed minor interval in the sketch's units. Perpendicular and tangent snaps use a placed line or polyline starting point. Escape cancels the active tool.

Move and Copy use a base point and a destination. Rotate and Scale use a numeric value and a pivot. Mirror creates copies across a two-point axis. Pattern uses the displacement between two picks as spacing, with the original included in the instance count. Trim, Extend and Split edit individual lines. Trim and Extend use visible lines, straight polyline segments, arcs and circles as cutting geometry. Offset creates a parallel line or concentric circle/arc. Fillet and Chamfer modify two lines that share an endpoint. Each successful edit is one undo operation.

In Model, choose **Tools → DXF files → Import DXF as sketch**, pick a file, then select its destination plane. The file’s X and Y become U and V on that plane. Finish to add a new sketch or cancel to discard it. A part with assigned units requires matching DXF units. An unassigned new part can keep the file's units unspecified until you choose them. The destination choices follow the backend’s authoring capability.

**Export selected sketch as DXF** writes the selected sketch’s local geometry and assigned drawing units for any saved principal plane. For example, a 100 × 40 rectangle on XZ opens as a 100 × 40 rectangle in file XY. The Sketch **Drawing** menu exports the current edit. DXF supports planar lines, circles, circular arcs, straight polylines, recognized dimensions and layers. T360 XDATA carries supported metadata, including feature roles. The import report lists DXF version, units, supported entities, expanded inserts and omitted types. Keep the native format to preserve driving constraints and GD&T.

**File actions** in the Sketch browser exchanges individual `{name, sketch}` JSON files. Import a sketch file in a new sketch session. **History → Restore** loads the saved or pre-edit version of the current sketch. In Projects, **Export working part JSON** saves the complete part, including its ordered feature history. **Import part JSON as project** opens a separate project and retains the existing working drafts.

## Constraints and measurement

Select source geometry and open **Constraints** in the sketch browser. A closed axis-aligned rectangle can use **Drive rectangle width and height**. This creates four axis constraints, a fixed base vertex and two signed driving dimensions. Editing either driving value solves the connected entities and updates linked reference dimensions. Separate connected components retain their coordinates. A radial-only edit preserves the center and any arc angles. Use driving dimensions to change constrained geometry, or remove the relevant constraints first.

The solver supports the geometry combinations offered in the constraint panel. Parallel, perpendicular, angular, collinear and equal-length constraints use lines. Coincident, projected distance and symmetry use vertices or centers. Radius, diameter, concentric and equal radius apply to circles/arcs. Tangency currently uses the supporting line and circle or two externally tangent circles. Rank diagnostics report remaining degrees of freedom and dependent equations. Incompatible duplicate targets are reported separately from cases where the numerical solver cannot find a solution within tolerance.

Open **Features & measurements** and press **Recognize features**. Recognized boundaries include simple straight-edged closed polylines, isolated four-line rectangles with matching endpoints, and circles explicitly marked as boundaries. A circle inside one recognized profile is a candidate. Select **Confirmed hole** or **Reference geometry** to record engineering intent. Multiple containing profiles require an explicit boundary selection. Construction circles and reference geometry keep their own classifications.

Select entities and choose a measurement. The backend evaluates projected distances, point and center distances, circle and segment gaps, radius/diameter, line angle and analytical bounding extents. Circles can be measured to a finite line or a closed profile. For an axis-aligned rectangle, choose a side for wall clearance. For rotated or irregular polygons, minimum clearance uses the actual finite edges and a point-in-polygon test. Circular boundaries use analytical containment. The result includes the drawing revision, source IDs, algorithm, witness coordinates and containment status. The viewport draws the witness as a dashed path. In Select, drag a dimension label or leader to reposition it.

## Tolerance studies

Use **Tolerance Analysis** for a signed 1D stack. Each term can have symmetric or asymmetric dimensional bounds and an independent uniform or normal sampling distribution. Uniform sampling defaults to the specified tolerance bounds. A normal model uses an explicit mean deviation and standard deviation. Worst case propagates the signed absolute bounds. RSS combines independent tolerance half-widths about their midpoints and is a tolerance index. Output limits are absolute dimensions. Results warn when the nominal output lies outside the entered limits.

In **Sketch**, measure a supported circular relationship and click **Study 2D variation**. Enter deviations for center X, center Y or diameter as applicable. The API accepts correlated normal inputs through a positive semidefinite correlation matrix. The browser exposes correlation for two enabled normal parameters. The solver resamples the circle geometry and reevaluates the selected relationship. It reports invalid, interfering and outside-specification counts. Interference and specification failures can overlap. The selected acceptance policy determines accepted samples, and yield uses the count of valid samples as its denominator. Reports preserve the seed, assumptions, recipe and geometry trace in JSON and CSV. Reopening the latest report highlights its witness if the working drawing revision still matches.

To run a CAD stack, finish or save the sketch and choose **Tools → Analyze Selected Sketch** in Model. The analysis keeps that source while you select other sketches. For 2D studies on a sketch draft, use the result's CSV or JSON export to retain the report. Engineering Reports links studies of committed geometry to the exact sketch and revision.

## Solid modeling and GD&T

Extrude and Revolve use recognized closed profiles from the selected sketch. To drill from another sketch, select its circle and choose **Modify → Hole** with the earlier solid as the base. **Combine** takes distinct earlier feature results for Union, Subtract or Intersect. Fillet and Chamfer use edges of a displayed base feature. The tree shows one ordered history and labels each feature with its source sketch. If an edge reference becomes invalid, replay identifies the affected feature so you can correct the edit or remove and recreate that feature. The kernel supplies exact volumes, surface areas, extents, face areas and edge lengths. Three.js displays the tessellated result.

Use the **Model** ribbon to open Sketch or choose an operation and set its parameters in Properties. The **Model Browser** shows the part origin, named sketches, ordered feature history and imported STEP previews. **Inspect** controls solid, face and edge selection. **View** groups standard camera views and projection. Use **Tools → STEP files** for interchange. The bottom status bar shows orientation, projection and grid intervals.

Click a face, edge or corner on the upper-right ViewCube to change orientation at the current pan and zoom. **Views** also provides all 26 orientations through a keyboard-accessible selector and lets you switch between World (Z-up) and Y-up navigation axes. Changing axes relevels the camera around its current line of sight. **Home** recenters and fits the model in the active frame’s isometric view. View transitions respect reduced-motion settings.

The viewport opens with an XY reference grid, the world origin, and red X, green Y, and blue Z axes, including when it is empty. The lower-left XYZ indicator shows the camera’s orientation relative to the world. **Top** looks toward the XY plane from +Z and uses World (Z-up). The optional Y-up setting changes ViewCube and orbit navigation for other views. Model coordinates, the XY grid, and the XYZ indicator retain the world reference frame.

Use **Display** in the viewport to toggle the grid, axes, origin, XYZ indicator, and committed sketches. Existing solid bodies are opaque by default. While editing, choose **Transparent** or **Hidden** to change how they appear. **Grid Settings** sets the minor and major spacings in millimeters, with defaults of 10 and 50 mm. Adaptive spacing adjusts the intervals as you zoom and keeps the grid anchored at world zero. Origin references stay outside solid selection, kernel measurements, model extents, tolerance studies and STEP geometry.

STEP export regenerates the exact selected solid. STEP import opens supported solids up to 5 MB for inspection and kernel measurements. Imported STEP carries geometry, with feature history, material annotations and semantic PMI outside this workflow.

### Author engineering annotations

In **Dimensions & GD&T**, choose a **Source sketch** and select **Edit annotations**. This works with finished sketches. Add datum identifiers, ordered datum reference frames, feature control frames and basic or reference dimension designations. **Add record**, **Update record** and **Remove** validate and stage the record set for the selected sketch. Remove dependent feature controls and datum frames before removing the records they reference.

Use **Apply annotations** to commit the staged records to the working part or **Cancel annotation edits** to discard them. The source stays fixed during the edit. Leaving the workspace discards the staged records. Use **Save Project** in CAD or Projects to keep applied records across reloads. Annotation-only changes advance the sketch revision for engineering references. A solid preview can be reused when its modeling inputs are still identical. Historical studies retain the source revision saved with the study.

Each mark belongs to its source sketch. Its attachment and label placement use local U/V coordinates, so two sketches can use identical coordinates and show their labels in different world locations. Validation covers reference integrity, unique datum labels and supported record combinations. Datum simulation, bonus tolerance and physical profile conformance are outside these structural checks. [ASME Y14.5 overview](https://www.asme.org/codes-standards/find-codes-standards/dimensioning-and-tolerancing)

## Versioned API

FastAPI exposes the request and response schemas in its OpenAPI documentation at `/docs` on the backend. The new workspace operations are stateless and use the supplied drawing revision.

| POST endpoint | Request and result |
| --- | --- |
| `/api/v1/drawings/validate-native` | Native sketch in and validated schema-1 sketch out. |
| `/api/v1/geometry/inspect` | Native sketch in and classified features with source IDs out. |
| `/api/v1/geometry/measure` | Sketch and measurement recipe in, nominal value and geometric witness out. |
| `/api/v1/geometry/study` | Measurement recipe, deviations, limits and seed in, simulated yield and trace out. |
| `/api/v1/sketches/solve` | Sketch and proposed constraints in, solver diagnostics and changed entities out. |
| `/api/v1/solids/model` | Version-2 part identity, source sketches and ordered recipes in, exact kernel properties and display geometry out. Legacy single-sketch requests remain supported. |
| `/api/v1/solids/export-step` and `/api/v1/solids/import-step` | Export replays feature recipes into STEP bytes. Import reads STEP bytes and returns viewable geometry with kernel properties. |
| `/api/v1/annotations/validate` | Sketch and annotation records in, structural validation report out. |

## Engineering fixtures and remaining scope

| Required fixture | Automated evidence |
| --- | --- |
| A, B and C. Centered, offset and oversized hole | [Geometry tests](../tests/backend/test_geometry.py) check the four side clearances, containment, rotated and concave boundaries, and circular profiles. |
| D, E and F. Worst case, RSS and repeatable analysis | [Scalar stack tests](../tests/backend/test_analysis.py) check 80 mm nominal, [78, 82] worst case, √2 mm RSS and 75% uniform yield for [79, 81]. [2D tests](../tests/backend/test_geometry_study.py) verify correlated center displacement and separate invalid/interfering counts. |
| G. Driving rectangle | [Constraint tests](../tests/backend/test_constraints.py) drive the width, preserve the height and retain unrelated geometry. |
| H. DXF round trip | [DXF tests](../tests/backend/test_dxf.py) check lines, circles, arcs, layers, units and supported metadata. |
| I. Measurement trace | [Geometry tests](../tests/backend/test_geometry.py) check revision, stable source IDs, algorithm and model-space witness. |
| Exact solid and annotation checks | API and kernel tests cover analytical properties, signed world bounds, positive and reversed revolution axes, both hole openings, world-space edge finishes and selected STEP results. GD&T tests verify accepted links and invalid combinations. [Solid API tests](../tests/backend/test_solids.py) [Principal-plane geometry tests](../tests/backend/test_work_plane_solids.py) [GD&T tests](../tests/backend/test_gdt.py) |

Ellipse, spline, point and slot entities, polyline bulges, editable DXF block definitions, and native DWG remain future interchange and geometry work. General mixed-curve profiles, assembly-wide variation, persistent topology remapping and full ASME conformance validation remain outside the implemented subsets. The [OpenCADStudio source and license review](reference/opencadstudio-analysis.md) records the architecture decisions behind these boundaries.

Sketches share one part unit. If a saved part includes XZ or YZ features, open it in CAD and select an entry under **Feature history**. The viewport displays that solid, and **Properties** shows its volume, area and world-axis extents. Positive pads extend toward +Z on XY, −Y on XZ and +X on YZ. The standard ribbon offers sketch creation, extrusion, revolution and through-hole authoring on XY, XZ and YZ with a backend that advertises principal-plane support. Native part JSON preserves all three planes. [Principal-plane coordinate contract](work-plane-coordinate-system.md) [Stage verification](testing/step-08-verification.md#step-087-cross-plane-operations-and-regeneration)

If a driving edit moves material clear of a downstream hole, **Finish Sketch** identifies the hole and its source sketch. The previous solid stays visible in CAD. Correct the driving value and finish again, or choose **Cancel Sketch** to discard the edit. **Export STEP** is available for the current committed feature result after returning to Model. [Sketch validation](../frontend/src/app/dxf/sketch-editor.ts)
