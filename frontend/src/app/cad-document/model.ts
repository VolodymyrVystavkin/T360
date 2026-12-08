import { millimetersPerUnit, normalizeSketch, type Sketch } from '../dxf/model';
import { operations, type SolidFeature } from '../solid/model';
import { newId } from '../core/id';
import { isWorkPlane, xyWorkPlane } from './work-plane';

export const untitledDrawing = 'Untitled drawing';

export interface DocumentSketch {
  name: string;
  visible: boolean;
  sketch: Sketch;
}

export interface DocumentFeature {
  sketch_id: string;
  recipe: SolidFeature;
}

export interface ParameterMetadata {
  name: string;
  value: number;
  unit: string | null;
  description?: string;
}

export interface CadDocument {
  schema_version: 2;
  document_id: string;
  name: string;
  revision: number;
  units: Sketch['units'];
  sketches: DocumentSketch[];
  active_sketch_id: string | null;
  features: DocumentFeature[];
  parameters: Record<string, ParameterMetadata>;
}

export interface CadDocumentDraft {
  document: CadDocument | null;
}

export function emptyPart(units: Sketch['units'] = 'mm', id = newId(), name = untitledDrawing): CadDocument {
  return {
    schema_version: 2, document_id: id, name, revision: 1, units,
    sketches: [], active_sketch_id: null, features: [], parameters: {},
  };
}

export function normalizeDocumentSketch(sketch: Sketch, name: string, visible: boolean): DocumentSketch {
  if (!sketch?.drawing_id || !Array.isArray(sketch.entities)) {
    throw new Error('A document sketch requires a drawing ID and geometry collection.');
  }
  return { name, visible, sketch: normalizeSketch(structuredClone(sketch)) };
}

export function activeSketch(document: CadDocument | null): DocumentSketch | undefined {
  return document?.sketches.find(({ sketch }) => sketch.drawing_id === document.active_sketch_id);
}

export function hasNonXYSketches(document: CadDocument | null): boolean {
  return !!document?.sketches.some(({ sketch }) => sketch.plane !== xyWorkPlane);
}

function checkFeatureOrder(features: readonly DocumentFeature[], sketchIds: Set<string>) {
  const earlier = new Set<string>();
  for (const { sketch_id, recipe } of features) {
    if (!sketchIds.has(sketch_id) || typeof recipe?.id !== 'string' || !recipe.id.trim() ||
        !Object.hasOwn(operations, recipe.kind)) {
      throw new Error('A solid feature must have an ID, supported kind and source sketch.');
    }
    if (earlier.has(recipe.id)) throw new Error('Solid feature IDs must be unique.');
    if (recipe.kind !== 'extrude' && recipe.kind !== 'revolve' && !earlier.has(recipe.base_id)) {
      throw new Error('A modification must reference an earlier feature in the part.');
    }
    if (recipe.kind === 'union' || recipe.kind === 'subtract' || recipe.kind === 'intersect') {
      if (recipe.base_id === recipe.tool_id || !earlier.has(recipe.tool_id)) {
        throw new Error('A Boolean operation needs two distinct earlier features in the part.');
      }
    }
    earlier.add(recipe.id);
  }
}

export function checkDocumentUnits(units: Sketch['units']) {
  if (units !== null && !Object.hasOwn(millimetersPerUnit, units)) {
    throw new Error('Choose a supported part unit: mm, cm, m, in or ft.');
  }
}

export function checkCadDocument(document: CadDocument) {
  const { schema_version, document_id, name, revision, units, sketches, active_sketch_id, features, parameters } = document;
  if (schema_version !== 2) throw new Error('Unsupported CAD document schema version.');
  if (
    typeof document_id !== 'string' ||
    !document_id ||
    typeof name !== 'string' || !name.trim() || name.length > 120 ||
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    !Array.isArray(sketches) ||
    !Array.isArray(features) ||
    !parameters ||
    typeof parameters !== 'object' ||
    Array.isArray(parameters)
  ) {
    throw new Error('This CAD document is incomplete.');
  }
  checkDocumentUnits(units);
  if (sketches.length > 32 || features.length > 30) {
    throw new Error('A CAD part supports up to 32 sketches and 30 solid features.');
  }
  if (units === null && sketches.length > 1) {
    throw new Error('Assign part units before adding another sketch.');
  }

  const sketchIds = new Set<string>();
  let entityCount = 0;
  for (const entry of sketches) {
    const { sketch } = entry;
    if (typeof entry.name !== 'string' || !entry.name.trim() || entry.name.length > 120 || typeof entry.visible !== 'boolean') {
      throw new Error('Each sketch requires a name and visibility setting.');
    }
    if (typeof sketch.drawing_id !== 'string' || !sketch.drawing_id.trim() || sketchIds.has(sketch.drawing_id)) {
      throw new Error('Sketch IDs must be nonempty and unique in the part.');
    }
    sketchIds.add(sketch.drawing_id);
    if (!isWorkPlane(sketch.plane)) throw new Error(`Sketch "${entry.name}" requires a supported work plane.`);
    if (sketch.units !== units) {
      throw new Error(`Sketch "${entry.name}" uses ${sketch.units ?? 'unspecified units'}. Choose geometry in ${units ?? 'the part units'}.`);
    }
    if (!Number.isSafeInteger(sketch.revision) || sketch.revision < 1) {
      throw new Error('Each sketch requires a valid revision.');
    }
    const records = [...sketch.entities, ...sketch.annotations, ...(sketch.constraints ?? []), ...(sketch.gdt ?? [])];
    const ids = records.map(({ id }) => id);
    if (ids.some((id) => typeof id !== 'string' || !id.trim()) || new Set(ids).size !== ids.length) {
      throw new Error(`Record IDs must be nonempty and unique within sketch "${entry.name}".`);
    }
    entityCount += sketch.entities.length;
  }
  if (entityCount > 10_000) throw new Error('A CAD part supports up to 10,000 sketch entities.');
  if (sketches.length ? !sketchIds.has(active_sketch_id ?? '') : active_sketch_id !== null) {
    throw new Error('The active sketch must belong to the part.');
  }
  for (const parameter of Object.values(parameters)) {
    if (
      !parameter ||
      typeof parameter.name !== 'string' ||
      !Number.isFinite(parameter.value) ||
      (parameter.unit !== null && typeof parameter.unit !== 'string')
    ) {
      throw new Error('Document parameters require a name, finite value and unit or null.');
    }
  }
  checkFeatureOrder(features, sketchIds);
}

/** Normalize detached data at the document load boundary. */
export function loadCadDocument(input: CadDocument): CadDocument {
  const { sketches, ...part } = input;
  if (part.schema_version !== 2) throw new Error('Unsupported CAD document schema version.');
  if (!Array.isArray(sketches)) throw new Error('This CAD document is incomplete.');
  const document = {
    ...structuredClone(part),
    sketches: sketches.map(({ sketch, name, visible }) => normalizeDocumentSketch(sketch, name, visible)),
  };
  checkCadDocument(document);
  return document;
}
