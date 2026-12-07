import { loadCadDocument, type CadDocument } from './model';
import { fromLegacyProject, type LegacyProjectData } from './release-one';

export interface PartProjectData {
  schema_version: 2;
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
  if (!data || typeof data !== 'object' || !('schema_version' in data) || data.schema_version !== 2 ||
      !('document' in data) || !data.document || typeof data.document !== 'object') {
    throw new Error('Choose a T360 part JSON file with schema version 2.');
  }
  return partPayload(loadCadDocument(data.document as CadDocument));
}

export function partPayload(document: CadDocument): PartProjectData {
  return { schema_version: 2, document };
}
