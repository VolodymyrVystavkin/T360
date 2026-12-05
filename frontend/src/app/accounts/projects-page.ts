import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, OnInit, computed, inject, output, signal } from '@angular/core';
import { FormsModule, NgForm } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AnalysisResult } from '../analysis.service';
import { downloadText } from '../core/download';
import { StudyDraft, StudyDrafts } from '../core/workspace-storage';
import { GeometryStudyReport, GeometryStudyResult } from '../dxf/geometry-study';
import { LoadingOverlay } from '../loading/loading-overlay';
import { LoadingHandle, LoadingService } from '../loading/loading.service';
import { Project, ProjectSummary, ProjectWorkspace, projectsPath } from './projects';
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
};

@Component({
  selector: 'personal-projects',
  imports: [DatePipe, DecimalPipe, FormsModule, GeometryStudyReport, RouterLink, LoadingOverlay],
  templateUrl: './projects.html',
  styleUrl: './account.scss',
})
export class ProjectsPage implements OnInit {
  readonly workspace = inject(ProjectWorkspace);
  readonly drafts = inject(StudyDrafts);
  private readonly session = inject(AccountSession);
  private readonly loader = inject(LoadingService);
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
  activeName = '';
  activeDescription = '';
  studyChoice: StudyDraft['kind'] | '' = '';
  studyName = '';

  ngOnInit() {
    this.activeFields();
    void this.perform('load', () => this.refreshLists());
  }

  private activeFields() {
    this.activeName = this.workspace.active()?.name ?? '';
    this.activeDescription = this.workspace.active()?.description ?? '';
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
      this.error.set(errorMessage(error, 'Could not update the project. Please try again.'));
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

  create(form: NgForm) {
    if (form.invalid || !this.name.trim()) return;
    if (
      this.workspace.active() &&
      this.workspace.hasUnsavedWork() &&
      !window.confirm('Create a new project and discard unsaved workspace changes?')
    )
      return;
    return this.perform('create', async () => {
      await this.workspace.create(this.name, this.description);
      form.resetForm();
      this.activeFields();
      this.notice.set('Project created. Open Sketch to start drawing.');
      await this.refreshLists();
    });
  }

  open(project: ProjectSummary) {
    if (
      this.workspace.hasUnsavedWork() &&
      !window.confirm('Opening the saved project discards unsaved workspace changes. Continue?')
    )
      return;
    return this.perform('open', async (operation) => {
      await this.workspace.open(project.id);
      this.activeFields();
      this.notice.set(`${project.name} is open.`);
      operation.update({ message: 'Loading the project’s saved studies…' });
      await this.loadStudies(0);
    });
  }

  save(form: NgForm) {
    if (form.invalid || !this.activeName.trim()) return;
    return this.perform('save', async () => {
      await this.workspace.save(this.activeName, this.activeDescription);
      this.notice.set('Project saved.');
      await this.loadProjects(0);
    });
  }

  remove(project: Project) {
    if (!window.confirm(`Permanently delete ${project.name} and its saved studies?`)) return;
    return this.perform('delete', async () => {
      await this.workspace.remove(project);
      this.activeFields();
      this.notice.set('Project deleted.');
      await this.refreshLists();
    });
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
      const saved = await this.session.request<SavedStudy>(
        'POST',
        `${projectsPath}/${project.id}/studies`,
        {
          kind: draft.kind,
          name: this.studyName,
          input: draft.input,
          project_revision: project.revision,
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
