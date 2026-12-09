# DXF exchange in the CAD workspace

Use `/cad` to edit native sketches in the shared Three.js viewport. The legacy `/dxf` entry opens Sketch in that workspace. FastAPI and ezdxf handle import and export. [CAD workspace guide](cad-workspaces.md)

## Run

Use the root README setup. Install the updated backend requirements (`.venv/bin/pip install -r backend/requirements.txt`) and frontend lockfile (`cd frontend && npm ci`). Run the API and frontend, or run `docker compose up --build` from the repository root.

Choose **Load example** for a synthetic mounting plate, or import an ASCII DXF up to 5 MB. Select a tool and click two points. Circle clicks specify center and radius; rectangle clicks specify opposite corners. Measurements use model coordinates. Select existing geometry to edit its point coordinates, layer, radius, or arc angles. Scroll zooms about the pointer; the pan tool moves the view. Snap rounds to one drawing unit.

From Model, choose a drawing and a destination plane. From a new empty sketch, the selected sketch plane is already the destination. File X and Y become local U and V on that plane. Export reverses the mapping for the selected sketch. Use native part JSON to retain the plane, driving constraints and GD&T, or STEP to exchange the exact solid in world coordinates. With a plane-capable backend, the standard build offers all three principal planes for new sketches. Local DXF export uses the selected saved sketch’s drawing coordinates.

Undo/redo retains up to 100 sketch snapshots in memory. Save/Restore keeps one native sketch in browser localStorage, distinct from DXF exports. This is not server project persistence or an append-only revision store. Unit assignment does not rescale geometry. Missing or unsupported DXF units require a user choice before export.

## Interchange support

| Entity | Import/export | Editing |
|---|---|---|
| LINE | XY plane endpoints | Numeric endpoints |
| CIRCLE | XY center and radius | Numeric center/radius |
| ARC | XY center, radius, CCW angles | Numeric properties |
| LWPOLYLINE / 2D POLYLINE | Straight vertices, closed flag | Numeric vertices |
| Bulged or wide polylines, entities with extrusion thickness | Omitted with report | Unsupported |
| DIMENSION | Supported linear/aligned/radius/diameter/two-line angular; see annotation guide | Linked annotation properties |
| INSERT | Supported XY geometry flattened with transforms; see CAD workflow guide | Numeric geometry |
| TEXT, MTEXT, other entities | Omitted with report | Unsupported |

Unsupported geometry, non-XY entities, annotation types and appearance are not preserved. Original files remain with the user. Export contains the supported native sketch only, not a lossless original-document round trip. Layers and supported units are regenerated; per-entity styles are not preserved. Arc display is sampled, while export retains analytic center/radius/angles.

## API

- `POST /api/v1/drawings/import-dxf`: raw ASCII DXF request body, normalized sketch response, warnings, nullable units.
- `POST /api/v1/drawings/export-dxf` accepts a native XY, XZ or YZ sketch with assigned units and writes a planar DXF in the sketch's local coordinates.

Import streams are limited to 5 MB, 10,000 supported entities, and a 15-second worker deadline. DXF processing runs in a separate process with CPU/address-space limits on Linux. This is bounded parsing, not a complete hostile-upload sandbox. Add authentication, rate limits, deployment isolation and concurrency quotas before shared public use.

## Hosting and remaining scope

The application requires its Python API. The existing Docker/nginx deployment serves UI and proxies `/api`; a static frontend deployment alone cannot provide DXF or tolerance services. Sites Workers hosting cannot run this FastAPI/ezdxf backend, so no incomplete static Site was published. Public hosting still requires a container/server target and HTTPS reverse proxy. Compose currently binds localhost deliberately.

Rotation, trim, general polyline drawing, constraints, topology validation, durable project/revision persistence, 3D CAD, agents and CFD remain later work. Browser visual/interaction QA has not been performed in this environment.

## Engineering annotations

The editor now includes automatic and manual linked dimensions on the dedicated `ASME Y14.5` layer. See [annotation tools, compatibility and limitations](annotations.md). The layer name is not a compliance claim.

## Cloud HTTP compatibility

Drawing, entity and annotation IDs use the shared UUID v4 generator in `frontend/src/app/core/id.ts`. It uses native `crypto.randomUUID()` when available, and `crypto.getRandomValues()` otherwise. The latter also works on ordinary HTTP origins, where `randomUUID()` is normally unavailable. Existing saved IDs are retained; no drawing migration is required.

If the browser console reports `crypto.randomUUID is not a function`, deploy the updated frontend build and refresh the browser cache. With the repository's Docker Compose deployment, run `docker compose up -d --build frontend` after updating the code. HTTPS enables the native secure-context API as well; localhost behavior can differ from a cloud HTTP URL.
