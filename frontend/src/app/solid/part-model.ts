import type { CadDocument, DocumentFeature } from '../cad-document/model';
import type { Sketch } from '../dxf/model';

export interface PartModelRequest {
  schema_version: 2;
  document_id: string;
  document_revision: number;
  units: NonNullable<Sketch['units']>;
  sketches: Sketch[];
  features: readonly DocumentFeature[];
  display_id: string;
}

export function partModelRequest(document: CadDocument | null, display?: string): PartModelRequest | null {
  if (!document?.units || !document.features.length) return null;
  const byId = new Map(document.sketches.map(({ sketch }) => [sketch.drawing_id, sketch]));
  const owners = new Set(document.features.map(({ sketch_id }) => sketch_id));
  return {
    schema_version: 2,
    document_id: document.document_id,
    document_revision: document.revision,
    units: document.units,
    sketches: Array.from(owners, (id) => byId.get(id)!),
    features: document.features,
    display_id: display && document.features.some(({ recipe }) => recipe.id === display)
      ? display : document.features.at(-1)!.recipe.id,
  };
}

export function modelingSignature(request: PartModelRequest | null): string | undefined {
  if (!request) return undefined;
  const { document_id, units, sketches, features, display_id } = request;
  return JSON.stringify([document_id, units, sketches.map(({ drawing_id, revision }) => [drawing_id, revision]),
    features, display_id]);
}
