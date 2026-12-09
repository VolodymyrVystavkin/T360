# Principal work-plane coordinate system

Version-3 projects and part files store XY, XZ and YZ sketches in their local coordinates. The viewport and the exact part worker use the same signed bases to place geometry in world millimeters. The standard build supports authoring on all three principal planes with a compatible backend. [Architecture decision](../ADR.md#adr-013--principal-work-plane-frames-and-safe-persistence) [Stage gates](../PROJECT_PLAN.md#step-08--principal-xy-xz-and-yz-work-planes)

## World and sketch coordinates

The engineering world is right-handed and Z-up. Each principal plane passes through `O = (0, 0, 0)` in world millimeters. A sketch stores two-dimensional `(u, v)` coordinates in the part's unit. Use `(u, v, w)` for a point expressed in the frame when a normal offset is required. The frame uses unit vectors `U` (local right), `V` (local up), and `N = U × V` (outward normal).

| Plane | `U` | `V` | `N` and positive extrusion | Local `(u,v,w)` → world | World `(x,y,z)` → local | Sketch view |
| --- | --- | --- | --- | --- | --- | --- |
| `XY` | `(1,0,0)` | `(0,1,0)` | `(0,0,1)` or +Z | `(u,v,w)` | `(x,y,z)` | Top, from +Z |
| `XZ` | `(1,0,0)` | `(0,0,1)` | `(0,-1,0)` or −Y | `(u,−w,v)` | `(x,z,−y)` | Front, from −Y |
| `YZ` | `(0,1,0)` | `(0,0,1)` | `(1,0,0)` or +X | `(w,u,v)` | `(y,z,x)` | Right, from +X |

The table's component permutations apply when the coordinate tuples use the same unit. The rotation matrices below use column vectors and basis columns `[U V N]`.

```text
R_XY          R_XZ          R_YZ
[ 1  0  0 ]   [ 1  0  0 ]   [ 0  0  1 ]
[ 0  1  0 ]   [ 0  0 -1 ]   [ 1  0  0 ]
[ 0  0  1 ]   [ 0  1  0 ]   [ 0  1  0 ]
```

For each frame, `RᵀR = I`, `det(R) = +1` and `R⁻¹ = Rᵀ`. Rigid rotations preserve lengths, angles and signed orientation. A counterclockwise sketch arc remains counterclockwise as seen from `+N`.

Let `s` be millimeters per document unit. The existing scales are `mm=1`, `cm=10`, `m=1000`, `in=25.4` and `ft=304.8`. Lengths such as radii and positive extrusion depths use `s` once. Angles stay in degrees at the sketch and recipe boundaries. A legacy drawing with unresolved units retains its stored numbers. Definitive millimeter geometry requires explicit unit assignment.

```text
P_world_mm        = O + s R (u, v, w)ᵀ
(u, v, w)ᵀ        = Rᵀ (P_world_mm − O) / s
direction_world   = R direction_local
direction_local   = Rᵀ direction_world
signed_distance   = (P_world_mm − O) · N
P_projected_world = P_world_mm − signed_distance N
```

Use `w = 0` for entities, dimension witnesses and annotation placements. Unit directions have no positional offset or length scale. For `(3,4,5)` mm, the expected world vectors are `(3,4,5)`, `(3,−5,4)` and `(5,3,4)` for `XY`, `XZ` and `YZ` respectively. For `(3,4)` mm on the plane, they are `(3,4,0)`, `(3,0,4)` and `(0,3,4)`. The TypeScript and Python tests read these values, signed fractional cases, large coordinates and equivalent unit examples from one fixture. [Shared coordinate fixture](../tests/fixtures/step-08-work-planes.json)

## Utility interfaces

- The frontend math accepts a plane ID and a finite positive millimeters-per-unit scale for point transforms. Local points can omit `w` to lie on the sketch plane. The inverse returns all three local components. Directions use rotation only. `intersectRayWithPlane()` accepts a world ray, returns a local `(u,v)` hit and returns `null` for invalid input, parallel directions or a hit behind the ray origin. [TypeScript frame utilities](../frontend/src/app/cad-document/work-plane.ts)
- The Three.js adapter exposes a rotation quaternion, a local-to-scene matrix and a rebased `Plane`. The matrix applies the document scale and then the world-to-scene translation. The quaternion and plane normal use unit directions. [Three.js adapter](../frontend/src/app/solid/work-plane-three.ts)
- The Python module returns the same world positions, directions and frame normals. `create_kernel_plane()` supplies the frame's U and N to `build123d.Plane` and accepts an optional world-space feature center. It loads build123d when constructing that plane, keeping the frame registry and math independent of the CAD kernel. [Python frame utilities](../backend/app/work_planes.py)

## Scene, picking and camera

The viewport keeps one scene and renderer. It uses the displayed solid's world bounds center as a floating render origin. Convert all exact world millimeter positions to scene positions by subtracting `renderOrigin` once before filling display buffers. Add it once when converting back to engineering coordinates. Sketch origin, camera target and render origin are independent. A solid mesh is already in world millimeters.

The viewport places each principal-plane mesh using the canonical frame and aligns the camera to the selected plane. Each committed sketch has a stable group keyed by drawing ID. Its strokes, construction curves, dimensions and engineering marks use its stored plane and units. The active sketch owns snapping, commands and annotation dragging. The standard build offers editing on all three planes with a compatible backend. Older backends keep XZ and YZ available as camera previews.

For a viewport-local CSS pixel `(x,y)` and size `(width,height)`, the camera ray starts at normalized device coordinates `(2x/width − 1, 1 − 2y/height)`. Device pixel ratio changes the rendering buffer. The pointer mapping continues to use CSS pixels. With a ray `A + tD` in world coordinates, use `t = ((O − A) · N) / (D · N)`. The equivalent scene-space calculation uses `O − renderOrigin` and the ray's scene origin. Normalize `D` for the angular threshold, reject nonfinite or degenerate inputs and hits behind the ray, and return an explicit invalid result for a parallel ray or unknown plane. Convert a valid hit to local `(u,v)` with the inverse transform. Reverse projection takes a local point through the same scene transform and active camera.

On explicit plane selection or entry into an existing sketch, save the model camera in world millimeters with projection, zoom, clipping and navigation frame. Use an orthographic sketch camera with target `T` on its plane, position `T + dN` with `d > 0`, up `V`, and camera forward `−N`. The right/up/outward basis is `[U V N]`. Project model bounds along `N` when choosing the camera distance and clip range. Restore a remembered sketch view only when the sketch ID and plane match and the pose is valid for the frame. Fit Sketch centers on the transformed local bounds. Pan translates along `U` and `V`. Zoom at the pointer preserves the local hit under the pointer. Finish, Save Sketch or Cancel restores the model camera and navigation frame. ViewCube and optional Y-up navigation remain presentation controls. Plane picking retains an explicit keyboard-accessible choice when projected planes overlap.

The Model ground grid remains world XY. In Sketch, the adaptive grid follows the active sketch frame. Grid controls specify millimeter intervals. Grid snap divides the displayed minor interval by the document's millimeters-per-unit factor and rounds in local coordinates. World axes and origin continue to describe the engineering world, including while aligned to XZ or YZ. Display references stay outside model extents and modeling inputs.

## Exact solid construction

The version-2 part worker resolves the source sketch for each recipe. Boundary recognition, containment of inner circles and the side test for a revolution axis use sketch-local coordinates. Straight boundary vertices map directly to world millimeters. Each analytic circle uses its transformed center, local horizontal direction `U` and normal `N`. OCCT constructs the face from these world-space wires. The display mesh and edge sample points come from the resulting world solid. [Kernel implementation](../backend/app/solid_kernel.py)

A positive extrusion of depth `d` ends at signed distance `d × s` from the source plane. A revolution transforms its ordered local axis points `A` and `B` and sweeps by the recipe angle around `B_world − A_world`. Reversing the points reverses the sweep. A through-hole locates the cutter from the drilling sketch even when its base belongs to a different plane. For circle center `C` in world millimeters, the cutter geometry is

```text
w           = (corner − O) · N                 for each of the eight world AABB corners
span        = max(w) − min(w)
margin      = max(0.01 mm, 1e-6 × span)
start       = C + (min(w) − margin) N
length      = span + 2 × margin
direction   = N
```

Booleans consume both earlier world solids directly. A fillet or chamfer resolves the selected edge ID on its earlier base. An unresolved edge returns its existing feature-specific error. [Geometry tests](../tests/backend/test_work_plane_solids.py)

## Engineering and file coordinates

| Data | Coordinate contract |
| --- | --- |
| Sketch measurement, dimension or tolerance term | Evaluate exact local geometry in sketch units. An intrinsic diameter or distance keeps its value and signature under a rigid change of frame. |
| Datum label, feature control frame or measurement witness | Resolve entity references on the owning sketch. Derive a GD&T leader anchor from its entity, or read a dimension’s local placement. Apply the owner’s frame and units, then subtract the render origin for display. |
| 2D DXF | Write local U and V as file X and Y. Assign a principal plane when importing eligible planar geometry. A DXF drawing alone cannot identify its original T360 plane. |
| STEP solid or topology measurement | Replay the selected feature and exchange its exact world-space B-rep. A positive pad extends along +Z on XY, −Y on XZ and +X on YZ. |
| Native part JSON | Preserve the assigned frame, local geometry, sketch identity, constraints, annotations and global feature order in the part envelope. |

## Numerical gates

| Quantity | STEP-08 test threshold |
| --- | --- |
| Rotation basis | Exact signed basis entries and determinant +1. Check normalized derived axes using `1 − dot(actual, expected) ≤ 1e-12` with signed expected directions. |
| Coordinate round trip | Per component in millimeters, `abs(error) ≤ 1e-9 mm + 1e-12 × abs(expected)`. Cover the valid coordinate range, negative and fractional values, supported units and a nonzero render origin. |
| Ray validity and restored sketch pose | Treat `abs(D_unit · N) ≤ 1e-12` as parallel. Require a finite target within `1e-7 mm` of the plane and the correct signed camera basis. |
| World kernel bounds | `1e-7 mm` absolute per component for the principal-plane fixtures. Include bounds and directed witnesses to catch mirrored results with equal volume. |
| Exact kernel volume and area | Relative `1e-8`, absolute `1e-5 mm³` for volume and `1e-5 mm²` for area. Retain existing assertions and record tolerances for exchange results separately if needed. |
| Screen projection | At most `0.25` CSS px for numerical projection and zoom-anchor round trips. Allow up to `1` CSS px for trusted pointer quantization and check driven geometry independently in model units. |

These gates measure different quantities. Existing local profile degeneracy rules, solver residual thresholds and sketch capture distances retain their own units. [Verification plan](testing/step-08-verification.md)
