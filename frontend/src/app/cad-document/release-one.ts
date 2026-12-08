import { normalizeSketch, type Sketch } from '../dxf/model';
import type { SolidFeature } from '../solid/model';
import {
  activeSketch,
  hasNonXYSketches,
  loadCadDocument,
  untitledDrawing,
  type CadDocument,
  type CadDocumentDraft,
} from './model';
import { xyWorkPlane } from './work-plane';

export { untitledDrawing } from './model';

export interface SingleSketchDrawing {
  name: string;
  sketch: Sketch;
}

export interface LegacyProjectData {
  drawing_name: string;
  sketch: (Omit<Sketch, 'plane'> & Partial<Pick<Sketch, 'plane'>>) | null;
  features: SolidFeature[];
}

export interface LegacyBrowserDraft {
  document: (Omit<CadDocument, 'schema_version' | 'sketches'> & {
    schema_version: 1;
    sketches: NonNullable<LegacyProjectData['sketch']>[];
  }) | null;
  finishedSketchIds: string[];
}

/** Source used by tolerance analysis while its API accepts a single native sketch. */
export interface CadAnalysisDrawingSource {
  readonly drawing: () => SingleSketchDrawing | null;
  readonly getSketch: (id: string) => SingleSketchDrawing | undefined;
  readonly storageError: () => string;
}

export function singleSketchDrawing(draft: CadDocumentDraft): SingleSketchDrawing | null {
  const entry = activeSketch(draft.document);
  return entry ? { name: entry.name, sketch: entry.sketch } : null;
}

export function readBrowserDraft(draft: CadDocumentDraft | LegacyBrowserDraft): CadDocument | null {
  if (!Object.hasOwn(draft, 'document')) throw new Error('Invalid CAD draft.');
  const document = draft.document;
  if (document === null) return null;
  if (document.schema_version !== 1) return loadCadDocument(document);
  if (!('finishedSketchIds' in draft) || !Array.isArray(draft.finishedSketchIds)) {
    throw new Error('This CAD draft is missing its sketch editing state.');
  }
  const finished = new Set(draft.finishedSketchIds);
  return loadCadDocument({
    ...document,
    schema_version: 2,
    units: document.sketches.length ? document.sketches[0].units : document.units ?? 'mm',
    sketches: document.sketches.map((sketch, index) => ({
      name: index === 0 ? document.name : `Sketch ${index + 1}`,
      visible: true,
      sketch: normalizeSketch({ ...sketch, edit_state: finished.has(sketch.drawing_id) ? 'finished' : 'editing' }),
    })),
  });
}

export function fromLegacyProject(data: LegacyProjectData, documentId?: string): CadDocumentDraft {
  const sketch = data.sketch ? normalizeSketch(data.sketch) : null;
  if (sketch && sketch.plane !== xyWorkPlane) throw new Error('Legacy projects support XY sketches. Use a version 3 part.');
  const id = documentId ?? sketch?.drawing_id;
  if (!id) return { document: null };
  const document = loadCadDocument({
    schema_version: 2,
    document_id: id,
    name: data.drawing_name,
    revision: 1,
    units: sketch ? sketch.units : 'mm',
    sketches: sketch ? [{ name: data.drawing_name, visible: true, sketch }] : [],
    active_sketch_id: sketch?.drawing_id ?? null,
    features: sketch
      ? data.features.map((recipe) => ({ sketch_id: sketch.drawing_id, recipe }))
      : [],
    parameters: {},
  });
  return { document };
}

export function activeFeatures(document: CadDocument | null): SolidFeature[] {
  return (
    document?.features
      .filter((feature) => feature.sketch_id === document.active_sketch_id)
      .map((feature) => feature.recipe) ?? []
  );
}

export function fitsLegacyProject(document: CadDocument | null): boolean {
  return !document || (document.sketches.length <= 1 && !Object.keys(document.parameters).length &&
    !hasNonXYSketches(document) && document.sketches.every((entry) => entry.visible));
}

export function toLegacyProject(draft: CadDocumentDraft): LegacyProjectData {
  if (!fitsLegacyProject(draft.document)) {
    throw new Error('The legacy project format supports one visible XY sketch and no document parameters.');
  }
  const drawing = singleSketchDrawing(draft);
  return {
    sketch: drawing?.sketch ?? null,
    drawing_name: (drawing?.name ?? draft.document?.name)?.trim().slice(0, 120) || untitledDrawing,
    features: activeFeatures(draft.document),
  };
}
