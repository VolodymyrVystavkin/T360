import { Injectable, inject, linkedSignal, signal } from '@angular/core';
import { CadDraftService } from '../cad-draft.service';
import { StudyDrafts, WorkspaceStorage } from '../core/workspace-storage';
import { Sketch } from '../dxf/model';
import { SolidFeature } from '../solid/model';
import { AccountSession } from './session';

export const projectsPath = '/api/v1/projects';
export const solidHistoryKey = 't360-solid-features';

export interface ProjectSummary {
  id: string;
  name: string;
  description: string;
  revision: number;
  updated_at: string;
}

interface ProjectData {
  sketch: Sketch | null;
  drawing_name: string;
  features: SolidFeature[];
}

export interface Project extends ProjectSummary {
  project_data: ProjectData;
}

interface SolidHistory {
  drawing_id: string;
  features: SolidFeature[];
}

@Injectable({ providedIn: 'root' })
export class ProjectWorkspace {
  private readonly session = inject(AccountSession);
  private readonly storage = inject(WorkspaceStorage);
  private readonly drafts = inject(StudyDrafts);
  private readonly cad = inject(CadDraftService);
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
    this.activate(project, scratch ? this.snapshot() : project.project_data);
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
          project_data: this.snapshot(),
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

  private activate(project: Project, data = project.project_data) {
    this.storage.useProject(project.id);
    if (data.sketch) {
      this.storage.write(solidHistoryKey, {
        drawing_id: data.sketch.drawing_id,
        features: data.features,
      });
      this.cad.capture(data.sketch, data.drawing_name);
    }
    this.active.set(project);
  }

  private snapshot(): ProjectData {
    const drawing = this.cad.drawing();
    const history = this.storage.read<SolidHistory>(solidHistoryKey);
    return {
      sketch: drawing?.sketch ?? null,
      drawing_name: drawing?.name.trim().slice(0, 120) || 'Untitled drawing',
      features:
        history && history.drawing_id === drawing?.sketch.drawing_id ? history.features : [],
    };
  }

  hasUnsavedWork() {
    const saved = this.active()?.project_data;
    const current = this.snapshot();
    return (
      current.sketch?.drawing_id !== saved?.sketch?.drawing_id ||
      current.sketch?.revision !== saved?.sketch?.revision ||
      (current.sketch && current.drawing_name !== saved?.drawing_name) ||
      JSON.stringify(current.features) !== JSON.stringify(saved?.features ?? [])
    );
  }
}
