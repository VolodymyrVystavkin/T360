import { Injectable, inject, linkedSignal, signal } from '@angular/core';
import { StudyDrafts, WorkspaceStorage } from '../core/workspace-storage';
import { CadDocumentStore } from '../cad-document/store';
import { fitsLegacyProject, fromLegacyProject, toLegacyProject } from '../cad-document/release-one';
import type { CadDocumentDraft, LegacyProjectData } from '../cad-document/release-one';
import { AccountSession } from './session';

export const projectsPath = '/api/v1/projects';
export interface ProjectSummary {
  id: string;
  name: string;
  description: string;
  revision: number;
  updated_at: string;
}

export interface Project extends ProjectSummary {
  project_data: LegacyProjectData;
}

@Injectable({ providedIn: 'root' })
export class ProjectWorkspace {
  private readonly session = inject(AccountSession);
  private readonly storage = inject(WorkspaceStorage);
  private readonly drafts = inject(StudyDrafts);
  private readonly documents = inject(CadDocumentStore);
  readonly active = linkedSignal((): Project | null => {
    this.storage.scope();
    return null;
  });
  readonly saving = signal(false);

  async create(name: string, description: string) {
    const scope = this.storage.scope();
    const project = await this.session.request<Project>(
      'POST',
      projectsPath,
      { name, description },
      true,
    );
    if (this.storage.scope() !== scope) return;
    const scratch = scope.projectId === null;
    const drafts = scratch ? this.drafts.items() : [];
    this.activate(project, scratch ? this.documents.snapshot() : undefined);
    this.drafts.items.set(drafts);
  }

  async open(id: string) {
    const scope = this.storage.scope();
    const project = await this.session.request<Project>(
      'GET',
      `${projectsPath}/${id}`,
      undefined,
      true,
    );
    if (this.storage.scope() === scope) this.activate(project);
  }

  async save(name?: string, description?: string) {
    const scope = this.storage.scope(),
      project = this.active();
    if (!project || this.saving()) return;
    this.saving.set(true);
    try {
      const saved = await this.session.request<Project>(
        'PUT',
        `${projectsPath}/${project.id}`,
        {
          name: name ?? project.name,
          description: description ?? project.description,
          revision: project.revision,
          project_data: toLegacyProject(this.documents.snapshot()),
        },
        true,
      );
      if (this.storage.scope() === scope) this.active.set(saved);
    } finally {
      this.saving.set(false);
    }
  }

  async remove(project: Project) {
    const scope = this.storage.scope();
    await this.session.request('DELETE', `${projectsPath}/${project.id}`, undefined, true);
    if (this.storage.scope() === scope) {
      this.active.set(null);
      this.storage.useProject(null);
    }
  }

  private activate(project: Project, scratch?: CadDocumentDraft) {
    const draft = scratch?.document
      ? { document: { ...scratch.document, document_id: project.id }, finishedSketchIds: scratch.finishedSketchIds }
      : fromLegacyProject(project.project_data, project.id);
    this.storage.useProject(project.id);
    this.documents.load(draft);
    this.active.set(project);
  }

  hasUnsavedWork() {
    const draft = this.documents.snapshot();
    if (!fitsLegacyProject(draft.document)) return true;
    const saved = this.active()?.project_data;
    const current = toLegacyProject(draft);
    return (
      current.sketch?.drawing_id !== saved?.sketch?.drawing_id ||
      current.sketch?.revision !== saved?.sketch?.revision ||
      (current.sketch && current.drawing_name !== saved?.drawing_name) ||
      JSON.stringify(current.features) !== JSON.stringify(saved?.features ?? [])
    );
  }
}
