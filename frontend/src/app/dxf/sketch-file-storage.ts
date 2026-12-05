import { computed, inject, Injectable } from '@angular/core';
import { ProjectWorkspace } from '../accounts/projects';
import { errorMessage } from '../accounts/session';
import type { SingleSketchDrawing } from '../cad-document/release-one';
import { WorkspaceStorage } from '../core/workspace-storage';
import { LoadingService } from '../loading/loading.service';

interface SaveResult {
  message: string;
  status?: 'Saved in this browser' | 'Saved to project' | 'Storage unavailable';
}

@Injectable()
export class SketchFileStorage {
  private readonly storage = inject(WorkspaceStorage);
  private readonly projects = inject(ProjectWorkspace);
  private readonly loading = inject(LoadingService);
  readonly projectData = computed(() => this.projects.active()?.project_data);
  readonly projectSaving = this.projects.saving.asReadonly();

  readLegacy() {
    return this.storage.read<SingleSketchDrawing>('t360-sketch');
  }

  saveStandalone(drawing: SingleSketchDrawing): SaveResult | Promise<SaveResult> | null {
    if (this.storage.scope().accountId) {
      if (this.projectSaving()) return null;
      if (!this.projectData()) {
        return { message: 'Create a project to save this drawing. Your draft is available in this tab.' };
      }
      return this.saveProject();
    }
    try {
      this.storage.write('t360-sketch', drawing);
      return { status: 'Saved in this browser', message: 'Sketch saved in this browser.' };
    } catch {
      return { status: 'Storage unavailable', message: 'Browser storage is unavailable or full.' };
    }
  }

  private async saveProject(): Promise<SaveResult> {
    try {
      await this.loading.run({
        scope: 'sketch-save',
        type: 'project-save',
        variant: 'inline',
        message: 'Saving the drawing…',
      }, () => this.projects.save());
      return { status: 'Saved to project', message: 'Drawing saved to project.' };
    } catch (error) {
      return { message: errorMessage(error, 'Could not save the drawing to the project.') };
    }
  }
}
