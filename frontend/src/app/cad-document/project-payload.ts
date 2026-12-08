import { hasNonXYSketches, loadCadDocument, type CadDocument } from './model';
import { fromLegacyProject, type LegacyProjectData } from './release-one';

export interface PartProjectData {
  schema_version: 2 | 3;
  document: CadDocument;
}

export type ProjectData = LegacyProjectData | PartProjectData;

export function projectDocument(data: ProjectData, projectId: string): CadDocument {
  return 'schema_version' in data
    ? readPartFile(data).document
    : fromLegacyProject(data, projectId).document!;
}

/** Native part files have the same envelope as server project data. */
export function readPartFile(data: unknown): PartProjectData {
  if (!data || typeof data !== 'object' || !('schema_version' in data) ||
      (data.schema_version !== 2 && data.schema_version !== 3) ||
      !('document' in data) || !data.document || typeof data.document !== 'object') {
    throw new Error('Choose a T360 part JSON file with schema version 2 or 3.');
  }
  const document = loadCadDocument(data.document as CadDocument);
  if (data.schema_version === 2 && hasNonXYSketches(document)) {
    throw new Error('XZ and YZ sketches require part JSON schema version 3.');
  }
  return { schema_version: data.schema_version, document };
}

export function partPayload(document: CadDocument, previousVersion: PartProjectData['schema_version'] = 2): PartProjectData {
  return { schema_version: previousVersion === 3 || hasNonXYSketches(document) ? 3 : 2, document };
}
