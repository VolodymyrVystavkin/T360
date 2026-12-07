import { inject, Injectable } from '@angular/core';
import { ProjectWorkspace } from '../accounts/projects';
import type { SingleSketchDrawing } from '../cad-document/release-one';
import { WorkspaceStorage } from '../core/workspace-storage';

@Injectable()
export class SketchFileStorage {
  private readonly storage = inject(WorkspaceStorage);
  private readonly projects = inject(ProjectWorkspace);
  readonly savedDocument = this.projects.savedDocument;
  readonly projectSaving = this.projects.saving;

  readLegacy() {
    return this.storage.read<SingleSketchDrawing>('t360-sketch');
  }

}
