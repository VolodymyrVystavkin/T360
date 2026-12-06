import { normalizeSketch, type Sketch } from '../dxf/model';
import { operations, type SolidFeature } from '../solid/model';
import { xyWorkPlane, type WorkPlane } from './work-plane';

export type DocumentSketch = Omit<Sketch, 'edit_state' | 'plane'> & { plane: WorkPlane };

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
  schema_version: 1;
  document_id: string;
  name: string;
  revision: number;
  units: Sketch['units'];
  sketches: DocumentSketch[];
  active_sketch_id: string | null;
  features: DocumentFeature[];
  parameters: Record<string, ParameterMetadata>;
}

export function normalizeDocumentSketch(sketch: Sketch): DocumentSketch {
  const { edit_state, ...geometry } = normalizeSketch(sketch);
  return { ...geometry, plane: geometry.plane ?? xyWorkPlane };
}

export function activeSketch(document: CadDocument | null): DocumentSketch | undefined {
  return document?.sketches.find((sketch) => sketch.drawing_id === document.active_sketch_id);
}

export function checkFeatureOrder(features: readonly DocumentFeature[], sketchIds: Set<string>) {
  const owners = new Map<string, string>();
  for (const { sketch_id, recipe } of features) {
    if (!sketchIds.has(sketch_id) || !recipe?.id || !Object.hasOwn(operations, recipe.kind)) {
      throw new Error('A solid feature must have an ID, supported kind and source sketch.');
    }
    if (owners.has(recipe.id)) throw new Error('Solid feature IDs must be unique.');
    if ('base_id' in recipe && owners.get(recipe.base_id) !== sketch_id) {
      throw new Error('A modification must reference an earlier feature in its source sketch.');
    }
    if (
      'tool_id' in recipe &&
      (recipe.tool_id === recipe.base_id || owners.get(recipe.tool_id) !== sketch_id)
    ) {
      throw new Error(
        'A Boolean operation needs two distinct earlier features in its source sketch.',
      );
    }
    owners.set(recipe.id, sketch_id);
  }
}

/** Validate the document envelope and use the existing native sketch normalization. */
export function loadCadDocument(input: CadDocument): CadDocument {
  const { schema_version, document_id, name, revision, active_sketch_id, features, parameters } =
    input;
  if (schema_version !== 1) throw new Error('Unsupported CAD document schema version.');
  if (
    typeof document_id !== 'string' ||
    !document_id ||
    typeof name !== 'string' ||
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    !Array.isArray(input.sketches) ||
    !Array.isArray(features) ||
    !parameters ||
    typeof parameters !== 'object' ||
    Array.isArray(parameters)
  ) {
    throw new Error('This CAD document is incomplete.');
  }
  const sketches = input.sketches.map((sketch) => {
    if (!sketch?.drawing_id || !Array.isArray(sketch.entities)) {
      throw new Error('A document sketch requires a drawing ID and geometry collection.');
    }
    return normalizeDocumentSketch(sketch);
  });
  const sketchIds = new Set(sketches.map((sketch) => sketch.drawing_id));
  const active = sketches.find((sketch) => sketch.drawing_id === active_sketch_id);
  if (
    sketchIds.size !== sketches.length ||
    (sketches.length ? !active : active_sketch_id !== null)
  ) {
    throw new Error('Sketch IDs must be unique and the active sketch must belong to the document.');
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
  return structuredClone({
    schema_version,
    document_id,
    name,
    revision,
    units: active?.units ?? null,
    sketches,
    active_sketch_id,
    features,
    parameters,
  });
}
