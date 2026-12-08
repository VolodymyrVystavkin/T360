## Multi-Agent Orchestration Policy

### Coordinator

The primary agent acts as the principal software architect, engineering coordinator and final reviewer.

The coordinator must use the configured custom subagents for substantial implementation and verification tasks.

### Available Subagents

**developer**
- Configuration: `.codex/agents/developer.toml`
- Model: `gpt-6.2-sol`
- Reasoning: high
- Purpose: implementation, debugging, bug fixes and test development.

**tester**
- Configuration: `.codex/agents/tester.toml`
- Model: `gpt-6-luna`
- Reasoning: low
- Purpose: automated test execution, regression testing, build verification and evidence collection.

### Mandatory Task Routing

For substantial implementation tasks, the coordinator must delegate implementation to the named developer subagent.

For comprehensive automated testing, the coordinator must delegate verification to the named tester subagent.

Use the actual subagent orchestration tools. Do not merely simulate agent roles in the primary conversation.

The coordinator should retain responsibility for:

- Architecture and system design.
- CAD geometry algorithms.
- Mathematical correctness.
- Parametric modeling decisions.
- Engineering acceptance criteria.
- Backward compatibility.
- Critical code review.
- Final acceptance.

### Development Workflow

1. Analyze user requirements.
2. Identify relevant architecture and constraints.
3. Define implementation scope and acceptance criteria.
4. Spawn the developer subagent.
5. Provide narrowly scoped implementation instructions.
6. Wait for the developer to complete.
7. Review changed files and implementation results.
8. Spawn the tester subagent.
9. Provide required verification commands and acceptance criteria.
10. Wait for test results.
11. Delegate confirmed defects back to the developer.
12. Repeat affected verification.
13. Perform final engineering review.
14. Report implementation results and unresolved limitations.

### Usage Optimization

Minimize total model consumption without sacrificing correctness.

- Do not use the coordinator for routine implementation that the developer can perform.
- Do not use the coordinator for comprehensive test execution.
- Execute trivial shell commands directly when spawning an agent would create unnecessary overhead.
- Do not duplicate repository exploration between agents.
- Provide each subagent with only the context necessary for its task.
- Avoid excessive terminal output and duplicated reports.
- Avoid unnecessary parallel agents.
- Reuse completed agent results.
- Close completed subagent threads when no longer needed.
- Do not repeat successful tests unless subsequent changes affect them.
- Do not allow subagents to delegate further work.
- Do not silently substitute more expensive models.

### Failure Handling

If the tester detects a failure, it must report evidence without modifying application code.

The coordinator must decide whether the failure requires implementation corrections, architectural investigation or environmental changes.

If configured agents are unavailable, report the limitation instead of silently performing substantial delegated work using the primary model.

If usage limits prevent execution, preserve completed work and report the current implementation state.

### Engineering Acceptance

No functionality may be classified as complete solely because a subagent claims success.

Require objective test evidence and verify critical engineering assumptions.

### Final Report

Include:

- Implemented functionality.
- Agents used.
- Actual models used, when verifiable.
- Changed files.
- Tests executed.
- Test results.
- Acceptance criteria status.
- Remaining limitations.
- Unresolved engineering risks.
# T360 repository guidance

- Keep `/cad` as the modeling workspace. Model, sketch-plane selection, sketch editing, feature configuration, feature preview and Inspect are interactions within it. Keep one scene, one WebGL renderer and one active camera controller across modes within the same account and project scope. Preserve the legacy CAD entry URLs.
- Render native sketches, previews and engineering marks in the shared scene. Use DOM overlays for projected labels and controls. The native `SketchEditor` supplies commands to that viewport. [ADR-011](ADR.md#adr-011--native-sketches-in-the-persistent-cad-scene) supersedes the Konva overlay and standalone DXF editor design.
- Keep camera orientation, projection, plane choice, commands and selection independent of document edits. Resolve sketch pointers with the shared camera ray and the assigned work plane. Publish exact native entities and feature recipes through `CadDocumentStore`. Keep undo, previews and canceled edits within their edit session.
- Keep sketch geometry in local 2D coordinates and map the common part unit to world millimeters at the scene and kernel boundaries. The current authoring path uses XY. STEP-08 defines right-handed XY, XZ and YZ frames through world origin and gates new planes on the complete modeling and persistence contracts. Offset planes and face attachment are outside STEP-08. Resolve entity references within their owning sketch and solid operands in the globally ordered part history. Preserve legacy reads, drawing and entity identities and feature order. [ADR-012](ADR.md#adr-012--versioned-multi-sketch-parts-and-ordered-replay) [Principal-plane contract](docs/work-plane-coordinate-system.md)
- Validate and replay a feature-owning sketch edit before publishing it. Keep failed candidates staged and leave the last valid part and solid available. Preserve exact source sketch IDs and revisions for saved tolerance studies and annotation links.
- Keep the Model Browser, Properties, ViewCube and status bar mounted through mode changes. Use the contextual ribbon and preserve docked desktop panels and compact Material drawers. The CAD-005 plan tracks consolidation of the current ribbon instances and selection state.
- Keep DXF and STEP as optional interchange. Retain FastAPI, ezdxf, SciPy and the build123d/OpenCASCADE kernel. Record technical and license evidence before introducing a production dependency.
- Use the applicable independent gates in PROJECT_PLAN.md. Verify the current stage with focused tests and the documented integration checks, record the actual evidence, then stop for project-owner review. [CAD-005 gates](PROJECT_PLAN.md#cad-005-current-implementation-and-stage-gates) [STEP-08 gates](PROJECT_PLAN.md#step-08--principal-xy-xz-and-yz-work-planes)
