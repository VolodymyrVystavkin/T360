import { normalizeSketch, type Sketch } from '../dxf/model';
import type { SolidFeature } from '../solid/model';
import { activeSketch, loadCadDocument, normalizeDocumentSketch, type CadDocument } from './model';

export const untitledDrawing = 'Untitled drawing';

export interface SingleSketchDrawing {
  name: string;
  sketch: Sketch;
}

export interface LegacyProjectData {
  drawing_name: string;
  sketch: Sketch | null;
  features: SolidFeature[];
}

export interface CadDocumentDraft {
  document: CadDocument | null;
  // Kept alongside the document for the legacy native sketch Finish/Edit contract.
  finishedSketchIds: string[];
}

/** Source used by tolerance analysis while its API accepts a single native sketch. */
export interface CadAnalysisDrawingSource {
  readonly drawing: () => SingleSketchDrawing | null;
  readonly storageError: () => string;
}

export function singleSketchDrawing(draft: CadDocumentDraft): SingleSketchDrawing | null {
  const sketch = activeSketch(draft.document);
  return sketch
    ? {
        name: draft.document!.name,
        sketch: {
          ...sketch,
          edit_state: draft.finishedSketchIds.includes(sketch.drawing_id) ? 'finished' : 'editing',
        },
      }
    : null;
}

export function fromLegacyProject(data: LegacyProjectData, documentId?: string): CadDocumentDraft {
  const sketch = data.sketch ? normalizeSketch(data.sketch) : null;
  const id = documentId ?? sketch?.drawing_id;
  if (!id) return { document: null, finishedSketchIds: [] };
  const document = loadCadDocument({
    schema_version: 1,
    document_id: id,
    name: data.drawing_name,
    revision: 1,
    units: sketch?.units ?? null,
    sketches: sketch ? [normalizeDocumentSketch(sketch)] : [],
    active_sketch_id: sketch?.drawing_id ?? null,
    features: sketch
      ? data.features.map((recipe) => ({ sketch_id: sketch.drawing_id, recipe }))
      : [],
    parameters: {},
  });
  return {
    document,
    finishedSketchIds: sketch?.edit_state === 'finished' ? [sketch.drawing_id] : [],
  };
}

export function activeFeatures(document: CadDocument | null): SolidFeature[] {
  return (
    document?.features
      .filter((feature) => feature.sketch_id === document.active_sketch_id)
      .map((feature) => feature.recipe) ?? []
  );
}

export function fitsLegacyProject(document: CadDocument | null): boolean {
  return !document || (document.sketches.length <= 1 && !Object.keys(document.parameters).length);
}

export function toLegacyProject(draft: CadDocumentDraft): LegacyProjectData {
  if (!fitsLegacyProject(draft.document)) {
    throw new Error('This release can save projects with one sketch and no document parameters.');
  }
  const drawing = singleSketchDrawing(draft);
  return {
    sketch: drawing?.sketch ?? null,
    drawing_name: draft.document?.name.trim().slice(0, 120) || untitledDrawing,
    features: activeFeatures(draft.document),
  };
}
