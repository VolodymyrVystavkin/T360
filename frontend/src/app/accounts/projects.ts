import { HttpErrorResponse } from '@angular/common/http';
import { computed, Injectable, inject, linkedSignal } from '@angular/core';
import { StudyDrafts, WorkspaceStorage } from '../core/workspace-storage';
import { CadDocumentStore, sameJsonValue } from '../cad-document/store';
import { emptyPart, type CadDocument } from '../cad-document/model';
import { partPayload, projectDocument, type PartProjectData, type ProjectData } from '../cad-document/project-payload';
import { newId } from '../core/id';
import type { Sketch } from '../dxf/model';
import { AccountSession, errorMessage } from './session';

export const projectsPath = '/api/v1/projects';
export interface ProjectSummary {
  id: string;
  name: string;
  description: string;
  revision: number;
  updated_at: string;
}

export interface Project extends ProjectSummary {
  project_data: ProjectData;
}

export type ProjectSource = 'empty' | 'draft';
type ProjectDetails = Pick<Project, 'name' | 'description'>;
type ProjectStatus = 'no-project' | 'unsaved' | 'saving' | 'saved' | 'save-failed' | 'revision-conflict';

interface SaveIssue {
  status: 'save-failed' | 'revision-conflict';
  message: string;
}

const savedProjectKey = 't360-saved-project';
const projectDetailsKey = 't360-project-details';
const revisionConflict: SaveIssue = {
  status: 'revision-conflict',
  message: 'This project has a newer saved revision. Create a project from your draft to keep a copy before reloading the saved version.',
};
const statusLabels: Record<ProjectStatus, string> = {
  'no-project': 'No project open',
  unsaved: 'Unsaved changes',
  saving: 'Saving',
  saved: 'Saved',
  'save-failed': 'Save failed',
  'revision-conflict': 'Revision conflict',
};

const savedData = (project: Project) => projectDocument(project.project_data, project.id);
function rejectsPlaneCapability(failure: unknown): boolean {
  if (!(failure instanceof HttpErrorResponse) || failure.status !== 422) return false;
  const detail = failure.error?.detail;
  if (detail?.code !== 'invalid_input' || !Array.isArray(detail.fields)) return false;
  return detail.fields.some((issue: { code?: string; field?: string[] } | null) =>
    issue?.code === 'literal_error' && issue.field?.length === 1 && issue.field[0] === 'payload_version');
}
const samePart = (a: CadDocument | null, b: CadDocument) =>
  !!a && sameJsonValue({
    ...a, name: a.name.trim(), active_sketch_id: b.active_sketch_id,
    sketches: a.sketches.map((entry) => ({ ...entry, name: entry.name.trim() })),
  }, b);
const sameDetails = (a: ProjectDetails, b: ProjectDetails) =>
  a.name === b.name && a.description === b.description;

@Injectable({ providedIn: 'root' })
export class ProjectWorkspace {
  private readonly session = inject(AccountSession);
  private readonly storage = inject(WorkspaceStorage);
  private readonly drafts = inject(StudyDrafts);
  private readonly documents = inject(CadDocumentStore);
  private readonly saved = linkedSignal(() => this.storage.scope().projectId
    ? this.storage.read<Project>(savedProjectKey)
    : null);
  readonly active = this.saved.asReadonly();
  private readonly stagedDetails = linkedSignal(() => this.storage.scope().projectId
    ? this.storage.read<ProjectDetails>(projectDetailsKey)
    : null);
  readonly details = computed(() => this.stagedDetails() ?? this.active());
  private readonly pending = linkedSignal(() => {
    this.storage.scope();
    return false;
  });
  private readonly issue = linkedSignal((): SaveIssue | null => {
    this.storage.scope();
    return null;
  });
  readonly saving = this.pending.asReadonly();
  readonly saveIssue = this.issue.asReadonly();
  readonly savedDocument = computed(() => {
    const project = this.active();
    return project ? savedData(project) : null;
  });
  readonly hasUnsavedWork = computed(() => {
    const draft = this.documents.document();
    const details = this.stagedDetails();
    const project = this.active();
    if (details && project && !sameDetails(details, project)) return true;
    const saved = this.savedDocument();
    return saved ? !samePart(draft, saved) : !!draft;
  });
  readonly status = computed<ProjectStatus>(() => {
    if (!this.active()) return 'no-project';
    if (this.saving()) return 'saving';
    return this.saveIssue()?.status ?? (this.hasUnsavedWork() ? 'unsaved' : 'saved');
  });
  readonly statusLabel = computed(() => statusLabels[this.status()]);
  readonly canCreateFromDraft = computed(() => !!this.documents.document() || !!this.drafts.items().length);
  readonly partEnvelopeVersion = computed(() => {
    const data = this.active()?.project_data;
    return data && 'schema_version' in data ? data.schema_version : 2;
  });

  async create(name: string, description: string, source: ProjectSource) {
    const copyDraft = source === 'draft';
    const draft = copyDraft ? this.documents.document() : null;
    // A copied part keeps its native geometry IDs and has its own document identity.
    const data = draft ? partPayload({ ...draft, document_id: newId() }, this.partEnvelopeVersion()) : undefined;
    return this.createProject(name, description, data, copyDraft);
  }

  async importPart(part: PartProjectData) {
    return this.createProject(part.document.name, '', part);
  }

  private async createProject(name: string, description: string, project_data?: ProjectData, copyDraft = false) {
    const scope = this.storage.scope();
    const studies = copyDraft ? this.drafts.items() : [];
    const project = await this.session.request<Project>(
      'POST',
      projectsPath,
      project_data ? { name, description, project_data } : { name, description },
      true,
    );
    if (this.storage.scope() !== scope) return false;
    const document = savedData(project);
    this.storage.useProject(project.id);
    this.loadSavedDocument(project, document);
    if (copyDraft) this.drafts.replace(studies);
    return true;
  }

  async open(id: string, reload = false) {
    const scope = this.storage.scope();
    const path = `${projectsPath}/${id}`;
    let project: Project;
    try {
      project = await this.session.request<Project>('GET', `${path}?payload_version=3`, undefined, true);
    } catch (error) {
      if (this.storage.scope() !== scope) return false;
      if (!rejectsPlaneCapability(error)) throw error;
      project = await this.session.request<Project>('GET', `${path}?payload_version=2`, undefined, true);
    }
    if (this.storage.scope() !== scope) return false;
    const document = savedData(project);
    this.storage.useProject(project.id);
    const base = this.active();
    if (!reload && base && this.hasUnsavedWork()) {
      const details = this.stagedDetails();
      if ((!details || sameDetails(details, project)) && samePart(this.documents.document(), document)) {
        this.remember(project);
      } else if (base.revision !== project.revision) {
        this.issue.set(revisionConflict);
      }
    } else {
      this.loadSavedDocument(project, document);
    }
    return true;
  }

  openScratch() {
    this.storage.useProject(null);
  }

  editDetails(changes: Partial<ProjectDetails>) {
    const project = this.active();
    if (!project) return;
    const previous = this.stagedDetails() ?? project;
    const details = {
      name: changes.name ?? previous.name,
      description: changes.description ?? previous.description,
    };
    this.setDetails(!this.saving() && sameDetails(details, project) ? null : details);
  }

  async save() {
    const scope = this.storage.scope();
    const project = this.active();
    if (!project || this.saving()) return false;
    const stagedDetails = this.stagedDetails();
    const name = stagedDetails?.name ?? project.name;
    const description = stagedDetails?.description ?? project.description;
    this.issue.set(null);
    this.pending.set(true);
    try {
      if (!name.trim()) throw new Error('Enter a project name in Projects and try Save Project again.');
      const saved = await this.session.request<Project>(
        'PUT',
        `${projectsPath}/${project.id}`,
        {
          name,
          description,
          revision: project.revision,
          project_data: partPayload(this.documents.document() ?? emptyPart('mm', project.id, name), this.partEnvelopeVersion()),
        },
        true,
      );
      if (this.storage.scope() !== scope) return false;
      if (this.stagedDetails() === stagedDetails && stagedDetails) this.setDetails(null);
      this.remember(saved);
      return true;
    } catch (error) {
      if (this.storage.scope() !== scope) return false;
      this.issue.set(error instanceof HttpErrorResponse && error.status === 409 &&
        error.error?.detail?.code !== 'project_payload_version_conflict' ? revisionConflict : {
        status: 'save-failed',
        message: error instanceof Error && !(error instanceof HttpErrorResponse) ? error.message :
          errorMessage(error, 'Could not save the project. Your working draft is still open. Try Save Project again.'),
      });
      throw error;
    } finally {
      if (this.storage.scope() === scope) this.pending.set(false);
    }
  }

  async remove(project: Project) {
    const scope = this.storage.scope();
    await this.session.request('DELETE', `${projectsPath}/${project.id}`, undefined, true);
    if (this.storage.scope() !== scope) return false;
    this.storage.discardProject(project.id);
    return true;
  }

  studySource(sketch: Sketch | undefined) {
    const saved = this.active();
    if (!saved || !('schema_version' in saved.project_data) || !sketch) return undefined;
    const document = this.savedDocument()!;
    if (!document.sketches.some((entry) => entry.sketch.drawing_id === sketch.drawing_id &&
        entry.sketch.revision === sketch.revision)) {
      throw new Error('Save the source sketch to this project before saving its study.');
    }
    return { document_id: document.document_id, sketch_id: sketch.drawing_id, sketch_revision: sketch.revision };
  }

  private loadSavedDocument(project: Project, document = savedData(project)) {
    this.documents.load({ document });
    this.setDetails(null);
    this.remember(project);
  }

  private remember(project: Project) {
    const details = this.stagedDetails();
    if (details && sameDetails(details, project)) this.setDetails(null);
    this.storage.write(savedProjectKey, project);
    this.saved.set(project);
    this.issue.set(null);
  }

  private setDetails(details: ProjectDetails | null) {
    this.storage.write(projectDetailsKey, details);
    this.stagedDetails.set(details);
  }
}
