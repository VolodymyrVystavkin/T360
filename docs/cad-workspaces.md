# T360 CAD workspaces

Open **CAD Workspace** at `/cad` to work in Model. For a new document, choose **Start 2D Sketch**, then select the XY reference plane in the viewport or use **XY Plane** in the plane picker. Choose **Edit Sketch** to revise a sketch already connected to solid features. Both actions display the contextual **Sketch** ribbon while the Model Browser, Properties panel and solid bodies remain in view.

- **Finish Sketch** validates the geometry and dimension references, commits the sketch to the working CAD document and returns to Model.
- **Save Sketch** validates and commits the sketch with its current editing state, including valid open geometry, then returns to Model. It also saves the active project. Without a project, the work stays available in the account's current tab.
- **Cancel Sketch** discards the current edit, including imports, constraint solves and undo history from that edit. Leaving the workspace also discards uncommitted sketch changes.

Release 1 saves one XY sketch per project. Create a new project for a separate drawing. Committing an imported drawing with a different drawing ID replaces the active sketch and its dependent feature recipes. **Save Project** is available on every Model ribbon tab when a project is open.

The `/sketch` and `/dxf` bookmarks open the CAD workspace in Sketch. The `/3d` and `/3d-model` bookmarks open it in Model. From an active project, use **Open sketch** or **Open CAD Workspace** to choose the entry view. The source links in Engineering Reports and Dimensions & GD&T open Sketch with the referenced geometry highlighted.

Model and Sketch share one Three.js scene and renderer. **Top** selects a world XY orthographic view and leaves the current modeling mode active. Starting or editing a sketch aligns the camera to XY. Scroll to zoom at the pointer, use **Pan** or a middle-button drag to move the view, and use **Fit** to frame the sketch. Returning to Model restores the previous camera and displays the committed sketch alongside the solid. Front, Back, Left, Right and Bottom are camera views. The current sketch contract accepts the world XY plane.

## Sketch and native files

Create or import a drawing in **Sketch**. The editor supports straight lines, construction geometry, polylines, corner and center rectangles, circles, three-point circles, regular polygons and circular arcs. Center-first and start-first arc methods share the same construction math. Arc Length means chord length. **Continue arc** uses the last endpoint of a selected line or the counterclockwise endpoint of a selected arc and takes one ending point. Exact input accepts `x,y`, `@dx,dy` and `@distance<angle`. Length suffixes can be converted into assigned drawing units.

Drag on empty canvas left to right for a selection window and right to left for crossing selection. Shift adds to a window selection. Endpoint, intersection, midpoint, center, origin, quadrant, perpendicular, tangent, nearest and grid snaps use a screen-space capture distance. Perpendicular and tangent snaps use a placed line or polyline starting point. Escape cancels the active tool.

Move and Copy use a base point and a destination. Rotate and Scale use a numeric value and a pivot. Mirror creates copies across a two-point axis. Pattern uses the displacement between two picks as spacing, with the original included in the instance count. Trim, Extend and Split edit individual lines. Trim and Extend use visible lines, straight polyline segments, arcs and circles as cutting geometry. Offset creates a parallel line or concentric circle/arc. Fillet and Chamfer modify two lines that share an endpoint. Each successful edit is one undo operation.

The **Drawing** menu offers DXF import and export. **File actions** in the Model Browser offers native JSON import and export. Native files carry entity IDs, units, layer state, annotations, driving constraints and editing state. Imports and **Restore** update the current edit. Choose **History → Restore** to open the last project save when a project is active, or the current committed sketch in the workspace tab. Native and DXF export download the sketch as it appears in the current edit. DXF supports planar lines, circles, circular arcs, straight polylines, supported dimensions and layers. T360 XDATA carries recognized entity metadata, including explicit feature roles. The import report records the DXF version, units code, supported entity count, expanded inserts and omitted types. DXF leaves driving constraints and GD&T records in the native sketch.

## Constraints and measurement

Select source geometry and open **Constraints** in the sketch browser. A closed axis-aligned rectangle can use **Drive rectangle width and height**. This creates four axis constraints, a fixed base vertex and two signed driving dimensions. Editing either driving value solves the connected entities and updates linked reference dimensions. Free geometry in a different connected component retains its coordinates. Ordinary point edits on constrained geometry should use the driving values or remove the relevant constraints first.

The solver supports the geometry combinations offered in the constraint panel. Parallel, perpendicular, angular, collinear and equal-length constraints use lines. Coincident, projected distance and symmetry use vertices or centers. Radius, diameter, concentric and equal radius apply to circles/arcs. Tangency currently uses the supporting line and circle or two externally tangent circles. Rank diagnostics report remaining degrees of freedom and dependent equations. Incompatible duplicate targets are reported separately from cases where the numerical solver cannot find a solution within tolerance.

Open **Features & measurements** and press **Recognize features**. Recognized boundaries include simple straight-edged closed polylines, isolated four-line rectangles with matching endpoints, and circles explicitly marked as boundaries. A circle inside one recognized profile is a candidate. Select **Confirmed hole** or **Reference geometry** to record engineering intent. Multiple containing profiles require an explicit boundary selection. Construction circles and reference geometry keep their own classifications.

Select entities and choose a measurement. The backend evaluates projected distances, point and center distances, circle and segment gaps, radius/diameter, line angle and analytical bounding extents. Circles can be measured to a finite line or a closed profile. For an axis-aligned rectangle, choose a side for wall clearance. For rotated or irregular polygons, minimum clearance uses the actual finite edges and a point-in-polygon test. Circular boundaries use analytical containment. The result includes the drawing revision, source IDs, algorithm, witness coordinates and containment status. The viewport draws the witness as a dashed path. In Select, drag a dimension label or leader to reposition it.

## Tolerance studies

Use **Tolerance Analysis** for a signed 1D stack. Each term can have symmetric or asymmetric dimensional bounds and an independent uniform or normal sampling distribution. Uniform sampling defaults to the specified tolerance bounds. A normal model uses an explicit mean deviation and standard deviation. Worst case propagates the signed absolute bounds. RSS combines independent tolerance half-widths about their midpoints and is a tolerance index. Output limits are absolute dimensions. Results warn when the nominal output lies outside the entered limits.

In **Sketch**, measure a supported circular relationship and click **Study 2D variation**. Enter deviations for center X, center Y or diameter as applicable. The API accepts correlated normal inputs through a positive semidefinite correlation matrix. The browser exposes correlation for two enabled normal parameters. The solver resamples the circle geometry and reevaluates the selected relationship. It reports invalid, interfering and outside-specification counts. Interference and specification failures can overlap. The selected acceptance policy determines accepted samples, and yield uses the count of valid samples as its denominator. Reports preserve the seed, assumptions, recipe and geometry trace in JSON and CSV. Reopening the latest report highlights its witness if the working drawing revision still matches.

To send a sketch to **Analyze Tolerances**, finish or save your changes, reopen Sketch and choose **Drawing → Analyze Tolerances**. For 2D studies run on a sketch draft, use the result's CSV or JSON export to retain the report. Engineering Reports stores studies of committed geometry.

## Solid modeling and GD&T

In **Model**, Extrude and Revolve become available when profile inspection recognizes a closed profile in the working sketch. Choose the profile and enter an extrusion depth or an XY revolution axis. Replay supports through cuts from explicit sketch circles, Boolean operations on earlier features, and fillet/chamfer on selected edges of a single solid. The model tree stores feature recipes for the active sketch in browser storage. If an edge changes during replay, its finishing operation requires a new edge selection. Kernel properties include volume, surface area, extents, selected face area and selected edge length. Three.js displays the separate tessellated faces and edges and provides perspective, orthographic and standard views.

Use the **Model** ribbon to open Sketch or choose an operation and set its parameters in Properties. **Modify** groups Hole, Fillet, Chamfer and Combine. The **Model Browser** keeps the sketch, ordered feature history, and imported STEP in separate groups. **Inspect** controls solid, face, and edge selection. **View** groups standard camera views and projection. Use **Tools → STEP files** for interchange. The bottom status bar shows the current orientation, projection, and grid intervals.

Click a face, edge or corner on the upper-right ViewCube to change orientation at the current pan and zoom. **Views** also provides all 26 orientations through a keyboard-accessible selector and lets you switch between World (Z-up) and Y-up navigation axes. Changing axes relevels the camera around its current line of sight. **Home** recenters and fits the model in the active frame’s isometric view. View transitions respect reduced-motion settings.

The viewport opens with an XY reference grid, the world origin, and red X, green Y, and blue Z axes, including when it is empty. The lower-left XYZ indicator shows the camera’s orientation relative to the world. **Top** looks toward the XY plane from +Z and uses World (Z-up). The optional Y-up setting changes ViewCube and orbit navigation for other views. Model coordinates, the XY grid, and the XYZ indicator retain the world reference frame.

Use **Display** in the viewport to toggle the grid, axes, origin, XYZ indicator, and committed sketches. Existing solid bodies are opaque by default. While editing, choose **Transparent** or **Hidden** to change how they appear. **Grid Settings** sets the minor and major spacings in millimeters, with defaults of 10 and 50 mm. Adaptive spacing adjusts the intervals as you zoom and keeps the grid anchored at world zero. Origin references stay outside solid selection, kernel measurements, model extents, tolerance studies and STEP geometry.

STEP export regenerates the exact selected solid. STEP import opens supported solids up to 5 MB for inspection and kernel measurements. Imported STEP carries geometry, with feature history, material annotations and semantic PMI outside this workflow.

In **Dimensions & GD&T**, add datum symbols, ordered datum reference frames, feature control frames and basic/reference dimension designations on the dedicated annotation layer. Records use stable geometry and dimension links. Supported validation covers reference integrity, unique datum labels, and the record combinations shown in the editor. The report lists deferred conformance checks, including datum simulation, bonus tolerance and profile conformance. Canvas symbols and the annotation report are a structured drafting foundation. [ASME Y14.5 overview](https://www.asme.org/codes-standards/find-codes-standards/dimensioning-and-tolerancing)

## Versioned API

FastAPI exposes the request and response schemas in its OpenAPI documentation at `/docs` on the backend. The new workspace operations are stateless and use the supplied drawing revision.

| POST endpoint | Request and result |
| --- | --- |
| `/api/v1/drawings/validate-native` | Native sketch in and validated schema-1 sketch out. |
| `/api/v1/geometry/inspect` | Native sketch in and classified features with source IDs out. |
| `/api/v1/geometry/measure` | Sketch and measurement recipe in, nominal value and geometric witness out. |
| `/api/v1/geometry/study` | Measurement recipe, deviations, limits and seed in, simulated yield and trace out. |
| `/api/v1/sketches/solve` | Sketch and proposed constraints in, solver diagnostics and changed entities out. |
| `/api/v1/solids/model` | Sketch and ordered feature recipes in, kernel properties and display geometry out. |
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
| Exact solid and annotation checks | [Solid tests](../tests/backend/test_solids.py) exercise analytical volumes, unit conversion, edge operations and STEP. [GD&T tests](../tests/backend/test_gdt.py) verify accepted links and invalid combinations. |

Ellipse, spline, point and slot entities, polyline bulges, editable DXF block definitions, and native DWG remain future interchange and geometry work. General mixed-curve profiles, assembly-wide variation, persistent topology remapping and full ASME conformance validation remain outside the implemented subsets. The [OpenCADStudio source and license review](reference/opencadstudio-analysis.md) records the architecture decisions behind these boundaries.
