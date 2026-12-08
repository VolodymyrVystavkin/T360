import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, OnInit, TemplateRef, computed, inject, output, signal, viewChild } from '@angular/core';
import { FormsModule, NgForm } from '@angular/forms';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AnalysisResult } from '../analysis.service';
import { CadDocumentStore } from '../cad-document/store';
import { partPayload, readPartFile } from '../cad-document/project-payload';
import { downloadText } from '../core/download';
import { StudyDraft, StudyDrafts } from '../core/workspace-storage';
import { GeometryStudyReport, GeometryStudyResult } from '../dxf/geometry-study';
import type { Sketch } from '../dxf/model';
import { LoadingOverlay } from '../loading/loading-overlay';
import { LoadingHandle, LoadingService } from '../loading/loading.service';
import { UiState } from '../ui/state';
import { Project, ProjectSource, ProjectSummary, ProjectWorkspace, projectsPath } from './projects';
import { AccountSession, errorMessage } from './session';

interface StudySummary {
  id: string;
  name: string;
  kind: StudyDraft['kind'];
  project_revision: number;
  created_at: string;
}

interface SavedStudy extends StudySummary {
  input: unknown;
  result: GeometryStudyResult | AnalysisResult | { result: AnalysisResult };
}

const projectMessages = {
  load: 'Loading saved projects and studies…',
  open: 'Opening the project and its engineering work…',
  create: 'Creating the project…',
  save: 'Saving the project…',
  delete: 'Removing the project and its saved studies…',
  study: 'Loading the selected study…',
  saveStudy: 'Saving the tolerance study…',
  import: 'Validating the part and creating a project…',
};

@Component({
  selector: 'personal-projects',
  imports: [DatePipe, DecimalPipe, FormsModule, GeometryStudyReport, RouterLink, LoadingOverlay, MatDialogModule, UiState],
  templateUrl: './projects.html',
  styleUrl: './account.scss',
})
export class ProjectsPage implements OnInit {
  readonly workspace = inject(ProjectWorkspace);
  private readonly documents = inject(CadDocumentStore);
  readonly part = this.documents.document;
  readonly drafts = inject(StudyDrafts);
  private readonly session = inject(AccountSession);
  private readonly loader = inject(LoadingService);
  private readonly dialog = inject(MatDialog);
  private readonly confirmation = viewChild.required<TemplateRef<unknown>>('confirmation');
  readonly visibleLoading = this.loader.visible('projects');
  readonly navigate = output<string>();
  readonly openSketch = output<void>();
  readonly projects = signal<ProjectSummary[]>([]);
  readonly studies = signal<StudySummary[]>([]);
  readonly openedStudy = signal<SavedStudy | null>(null);
  readonly loading = this.loader.pending('projects');
  readonly error = signal('');
  readonly notice = signal('');
  readonly pageSize = 30;
  readonly projectPage = signal(0);
  readonly studyPage = signal(0);
  readonly geometryResult = computed(() => {
    const selected = this.openedStudy();
    return selected?.kind === 'geometry' ? (selected.result as GeometryStudyResult) : null;
  });
  readonly stackResult = computed(() => {
    const selected = this.openedStudy();
    if (!selected || selected.kind === 'geometry') return null;
    return 'result' in selected.result
      ? selected.result.result
      : (selected.result as AnalysisResult);
  });
  name = '';
  description = '';
  studyChoice: StudyDraft['kind'] | '' = '';
  studyName = '';

  ngOnInit() {
    this.activeFields();
    void this.perform('load', () => this.refreshLists());
  }

  private activeFields() {
    this.openedStudy.set(null);
    this.studyPage.set(0);
    this.studyChoice = '';
    this.studyName = '';
  }

  private async perform(
    action: keyof typeof projectMessages,
    run: (operation: LoadingHandle) => Promise<void>,
  ) {
    if (this.loading()) return;
    this.error.set('');
    this.notice.set('');
    try {
      await this.loader.run(
        {
          scope: 'projects',
          type: 'project-' + action,
          variant: action === 'open' || action === 'load' ? 'assembly' : 'inline',
          message: projectMessages[action],
          blocking: true,
        },
        run,
      );
    } catch (error) {
      if (action !== 'save' || !this.workspace.saveIssue()) {
        this.error.set(errorMessage(error, error instanceof Error ? error.message :
          'Could not update the project. Please try again.'));
      }
    }
  }

  private async refreshLists() {
    const results = await Promise.allSettled([this.loadProjects(0), this.loadStudies(0)]);
    const failure = results.find((result) => result.status === 'rejected');
    if (failure) throw failure.reason;
  }

  async loadProjects(page = this.projectPage()) {
    this.projects.set(
      await this.session.request<ProjectSummary[]>(
        'GET',
        `${projectsPath}?limit=${this.pageSize}&offset=${page * this.pageSize}`,
        undefined,
        true,
      ),
    );
    this.projectPage.set(page);
  }

  async loadStudies(page = this.studyPage()) {
    const project = this.workspace.active();
    this.studies.set(
      project
        ? await this.session.request<StudySummary[]>(
            'GET',
            `${projectsPath}/${project.id}/studies?limit=${this.pageSize}&offset=${page * this.pageSize}`,
            undefined,
            true,
          )
        : [],
    );
    this.studyPage.set(page);
  }

  projectsPage(page: number) {
    return this.perform('load', () => this.loadProjects(page));
  }
  studiesPage(page: number) {
    return this.perform('load', () => this.loadStudies(page));
  }

  create(form: NgForm, source: ProjectSource) {
    if (form.invalid || !this.name.trim()) return;
    if (source === 'draft' && !this.workspace.canCreateFromDraft()) return;
    return this.perform('create', async () => {
      if (!(await this.workspace.create(this.name, this.description, source))) return;
      form.resetForm();
      this.activeFields();
      this.notice.set(source === 'empty' ? 'Empty project created.' : 'Project created from your draft.');
      await this.refreshLists();
    });
  }

  async open(project: ProjectSummary, reload = false) {
    if (
      reload &&
      this.workspace.hasUnsavedWork() &&
      !(await this.confirm('Reload saved version?', 'This replaces the working draft with the latest saved version.', 'Reload'))
    )
      return;
    return this.perform('open', async (operation) => {
      if (!(await this.workspace.open(project.id, reload))) return;
      this.activeFields();
      this.notice.set(`${project.name} is open.`);
      operation.update({ message: 'Loading the project’s saved studies…' });
      await this.loadStudies(0);
    });
  }

  openScratch() {
    if (this.loading()) return;
    this.workspace.openScratch();
    this.navigate.emit('cad');
  }

  exportPart() {
    const document = this.part();
    if (document) {
      const envelope = partPayload(document, this.workspace.partEnvelopeVersion());
      downloadText(JSON.stringify(envelope), document.name + '.t360-part.json', 'application/json');
    }
  }

  importPart(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || this.loading()) return;
    if (!file.name.toLowerCase().endsWith('.json') || file.size > 5 * 1024 * 1024) {
      this.error.set('Choose a native part JSON file up to 5 MiB.');
      return;
    }
    const scope = this.documents.snapshot().scope;
    return this.perform('import', async () => {
      const text = await file.text();
      if (this.documents.snapshot().scope !== scope) return;
      const part = readPartFile(JSON.parse(text));
      if (!(await this.workspace.importPart(part))) return;
      this.activeFields();
      this.notice.set('Part imported as a new project.');
      await this.refreshLists();
    });
  }

  save(form: NgForm) {
    if (form.invalid || !this.workspace.details()?.name.trim()) return;
    return this.perform('save', async () => {
      if (await this.workspace.save()) await this.loadProjects(0);
    });
  }

  async remove(project: Project) {
    if (!(await this.confirm('Delete project?', `This permanently deletes ${project.name} and its saved studies.`, 'Delete'))) return;
    return this.perform('delete', async () => {
      if (!(await this.workspace.remove(project))) return;
      this.activeFields();
      this.notice.set('Project deleted.');
      await this.refreshLists();
    });
  }

  private async confirm(title: string, message: string, action: string) {
    const dialog = this.dialog.open(this.confirmation(), {
      data: { title, message, action },
      width: '440px',
      maxWidth: 'calc(100vw - 32px)',
      maxHeight: 'calc(100dvh - 32px)',
      ariaLabelledBy: 'project-confirm-title',
      ariaDescribedBy: 'project-confirm-message',
      ariaModal: true,
      role: 'alertdialog',
    });
    return (await firstValueFrom(dialog.afterClosed())) === true;
  }

  chooseStudy(kind: StudyDraft['kind'] | '') {
    this.studyChoice = kind;
    this.studyName = this.drafts.items().find((draft) => draft.kind === kind)?.name ?? '';
  }

  saveStudy(form: NgForm) {
    const project = this.workspace.active();
    const draft = this.drafts.items().find((item) => item.kind === this.studyChoice);
    if (!project || !draft || form.invalid || !this.studyName.trim()) return;
    return this.perform('saveStudy', async () => {
      const source = draft.kind === 'stack' ? undefined : this.workspace.studySource((draft.input as { sketch?: Sketch }).sketch);
      const saved = await this.session.request<SavedStudy>(
        'POST',
        `${projectsPath}/${project.id}/studies`,
        {
          kind: draft.kind,
          name: this.studyName,
          input: draft.input,
          project_revision: project.revision,
          ...(source ? { source } : {}),
        },
        true,
      );
      this.openedStudy.set(saved);
      this.notice.set('Study saved.');
      await this.loadStudies(0);
    });
  }

  viewStudy(project: Project, study: StudySummary) {
    return this.perform('study', async () => {
      this.openedStudy.set(
        await this.session.request<SavedStudy>(
          'GET',
          `${projectsPath}/${project.id}/studies/${study.id}`,
          undefined,
          true,
        ),
      );
    });
  }

  exportStudy() {
    const selected = this.openedStudy();
    if (selected)
      downloadText(
        JSON.stringify(selected, null, 2),
        `t360-study-${selected.id}.json`,
        'application/json',
      );
  }
}
