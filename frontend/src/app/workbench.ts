import {
  Component, DestroyRef, afterRenderEffect, computed, inject, linkedSignal, signal, untracked, viewChild,
} from '@angular/core';
import { WorkspaceNav } from './ui/workspace-nav';
import { WorkspacePages } from './ui/workspace-pages';
import { WorkspaceSettings } from './ui/settings';
import { UiPreferences } from './ui/preferences';
import { UiState } from './ui/state';
import { WorkbenchHeader } from './workbench-header';
import { CadDraftService } from './cad-draft.service';
import { CadFeatures } from './cad-features';
import { DxfEditor } from './dxf/editor';
import { DecimalPipe, DOCUMENT } from '@angular/common';
import { FormsModule, NgForm } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { AnalysisInput, AnalysisResult, AnalysisService } from './analysis.service';
import { SolidWorkspace, type SketchEntryAction } from './solid/workspace';
import { EngineeringReports } from './ui/reports';
import { AnnotationWorkspace } from './gdt/workspace';
import { csv, downloadText } from './core/download';
import { StudyDrafts, WorkspaceStorage } from './core/workspace-storage';
import { ProfilePage } from './accounts/profile';
import { AccountSettingsPage } from './accounts/account-settings';
import { ProjectWorkspace } from './accounts/projects';
import { ProjectsPage } from './accounts/projects-page';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { hasVerifiedAccess } from './accounts/guards';
import { rememberReturnDestination } from './accounts/return-destination';
import { AccountSession, errorMessage, signOutScope } from './accounts/session';
import { LoadingService } from './loading/loading.service';
import { trackLoading } from './loading/loading-operation';
import { LoadingOverlay } from './loading/loading-overlay';
import { DeferredLoader } from './loading/deferred-loader';

const accountPages = ['projects', 'profile', 'settings/account'];

@Component({
  selector: 't360-workbench',
  imports: [
    WorkspaceNav,
    WorkspacePages,
    WorkspaceSettings,
    UiState,
    WorkbenchHeader,
    CadFeatures,
    DxfEditor,
    SolidWorkspace,
    EngineeringReports,
    AnnotationWorkspace,
    ProfilePage,
    AccountSettingsPage,
    ProjectsPage,
    DecimalPipe,
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    LoadingOverlay,
    DeferredLoader,
  ],
  templateUrl: './workbench.html',
  styleUrl: './workbench.scss',
})
export class Workbench {
  private readonly document = inject(DOCUMENT);
  cad = inject(CadDraftService);
  preferences = inject(UiPreferences);
  readonly session = inject(AccountSession);
  readonly storage = inject(WorkspaceStorage);
  readonly project = inject(ProjectWorkspace);
  private readonly studies = inject(StudyDrafts);
  private readonly loading = inject(LoadingService);
  readonly signOutError = signal('');
  private readonly signingOut = this.loading.pending(signOutScope);
  private readonly tab = linkedSignal((): 'cad' | 'manual' | null => { this.storage.scope(); return null; });
  get analysisTab() { return this.tab(); }
  set analysisTab(value) { this.tab.set(value); }
  get activeAnalysisTab() {
    return this.analysisTab || (this.cad.draft() ? 'cad' : 'manual');
  }
  openCadAnalysis() {
    this.analysisTab = 'cad';
    this.switchWorkspace('tolerance');
  }
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly params = toSignal(this.route.paramMap, { requireSync: true });
  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  readonly verified = computed(() => hasVerifiedAccess(this.session));
  private readonly sketchEditor = viewChild<DxfEditor>('sketchEditor');
  private readonly sketchEntryAction = signal<SketchEntryAction | null>(null);

  constructor() {
    afterRenderEffect(() => {
      const action = this.sketchEntryAction();
      if (!action) return;
      if (this.workspace !== 'dxf') {
        this.sketchEntryAction.set(null);
        return;
      }
      const editor = this.sketchEditor();
      if (!editor) return;
      this.sketchEntryAction.set(null);
      untracked(() => editor.ribbonAction(action));
    });
  }

  get workspace() {
    return this.params().get('workspace') ?? 'tolerance';
  }

  get authStatus() {
    return this.query().get('status') ?? '';
  }

  get accountPage() {
    return accountPages.includes(this.workspace);
  }

  switchWorkspace(value: string) {
    if (value === this.workspace) return;
    void this.router.navigateByUrl(value === 'dxf' ? '/sketch' : '/' + value);
  }

  async openSketchFromSolid(action?: SketchEntryAction) {
    const scope = this.storage.scope();
    const opened = await this.router.navigateByUrl('/sketch');
    if (opened && action && this.workspace === 'dxf' && scope === this.storage.scope()) {
      this.sketchEntryAction.set(action);
    }
  }

  retryWorkspace() {
    this.document.defaultView?.location.reload();
  }

  exitWorkbench() {
    rememberReturnDestination(null);
    void this.router.navigateByUrl('/login', { replaceUrl: true });
  }
  async signOut() {
    if (this.signingOut()) return;
    this.signOutError.set('');
    try {
      await this.session.signOut();
      this.exitWorkbench();
    } catch (error) {
      this.signOutError.set(errorMessage(error, 'Could not sign out. Please try again.'));
    }
  }
  private service = inject(AnalysisService);
  private readonly destroy = inject(DestroyRef);
  readonly analysisLoading = this.loading.visible('manual-analysis');
  readonly analysisNotice = linkedSignal(() => {
    this.storage.scope();
    return '';
  });
  busy = linkedSignal(() => { this.storage.scope(); return false; });
  error = linkedSignal(() => { this.storage.scope(); return ''; });
  result = linkedSignal((): AnalysisResult | null => { this.storage.scope(); return null; });
  private stack = linkedSignal((): Omit<AnalysisInput, 'components'> & { components: StackRow[] } => {
    this.storage.scope();
    return {
      components: [
        { name: 'Housing', nominal: 50, tolerance: 0.2, coefficient: 1 },
        { name: 'Shaft', nominal: 30, tolerance: 0.1, coefficient: -1 },
        { name: 'Spacer', nominal: 19.5, tolerance: 0.05, coefficient: -1 },
      ],
      lower_spec: 0.2, upper_spec: 0.8, samples: 10000, seed: 42,
    };
  });
  get input() { return this.stack(); }
  private evaluated = linkedSignal((): AnalysisInput | null => { this.storage.scope(); return null; });
  invalidate() {
    this.result.set(null);
    this.evaluated.set(null);
    this.error.set('');
    this.analysisNotice.set('');
  }
  add() {
    this.input.components.push({
      name: `Component ${this.input.components.length + 1}`,
      nominal: 0,
      tolerance: 0.1,
      coefficient: 1,
    });
    this.invalidate();
  }
  remove(index: number) {
    this.input.components.splice(index, 1);
    this.invalidate();
  }
  asymmetric(row: StackRow, enabled: boolean) {
    row.asymmetric = enabled;
    if (enabled) {
      row.plus ??= row.tolerance;
      row.minus ??= row.tolerance;
    }
    this.invalidate();
  }
  run(form: NgForm) {
    if (form.invalid || this.busy()) return;
    this.invalidate();
    if (this.input.lower_spec >= this.input.upper_spec) {
      this.error.set('Lower specification must be below upper specification.');
      return;
    }
    const request: AnalysisInput = {
      ...this.input,
      components: this.input.components.map(
        ({ asymmetric, distributionKind, mean, sigma, plus, minus, ...row }) => ({
          ...row,
          ...(asymmetric ? { plus, minus } : {}),
          ...(distributionKind === 'normal'
            ? { distribution: { kind: 'normal', mean: mean!, standard_deviation: sigma! } }
            : {}),
        }),
      ),
    };
    this.busy.set(true);
    const scope = this.storage.scope();
    this.service
      .analyze(request)
      .pipe(
        trackLoading(
          this.loading,
          {
            scope: 'manual-analysis',
            type: 'monte-carlo',
            variant: 'analysis',
            message: 'Evaluating tolerances and running Monte Carlo…',
            blocking: true,
          },
          () => {
            if (this.storage.scope() !== scope) return;
            this.busy.set(false);
            this.analysisNotice.set('Stopped waiting for the tolerance analysis.');
          },
        ),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe({
        next: (result) => {
          if (this.storage.scope() !== scope) return;
          this.evaluated.set(request);
          this.result.set(result);
          this.studies.record({ kind: 'stack', name: 'Manual tolerance stack', input: request });
          this.busy.set(false);
        },
        error: (error) => {
          if (this.storage.scope() !== scope) return;
          this.error.set(
            error.status === 422
              ? 'Check the dimensions and simulation limits. The server rejected this input.'
              : errorMessage(
                error,
                'Cannot reach the analysis service. Check that the backend is running and try again.',
              ),
          );
          this.busy.set(false);
        },
      });
  }
  barHeight(count: number, counts: number[]) {
    return (100 * count) / Math.max(...counts, 1);
  }
  exportResult(format: 'csv' | 'json' = 'json') {
    const input = this.evaluated();
    const result = this.result();
    if (!input || !result) return;
    if (format === 'json') {
      downloadText(
        JSON.stringify({ input, result }, null, 2),
        'tolerance-analysis.json',
        'application/json',
      );
      return;
    }
    downloadText(
      csv([
        ['Metric', 'Value'],
        ['Nominal', result.nominal],
        ['Worst-case lower', result.worst_case.lower],
        ['Worst-case upper', result.worst_case.upper],
        ['RSS half-width', result.rss.half_width],
        ['Lower absolute specification', input.lower_spec],
        ['Upper absolute specification', input.upper_spec],
        ['Yield (%)', result.monte_carlo.yield_percent],
        ['Accepted samples', result.monte_carlo.accepted_samples],
        ['Invalid samples', result.monte_carlo.invalid_samples],
        ['Samples', input.samples],
        ['Seed', input.seed],
        ['Assumptions', result.insights.join(' | ')],
        [],
        [
          'Component',
          'Nominal',
          'Lower deviation',
          'Upper deviation',
          'Coefficient',
          'Distribution',
        ],
        ...input.components.map((row) => [
          row.name,
          row.nominal,
          -(row.minus ?? row.tolerance),
          row.plus ?? row.tolerance,
          row.coefficient,
          JSON.stringify(row.distribution ?? { kind: 'uniform' }),
        ]),
      ]),
      'tolerance-analysis.csv',
      'text/csv',
    );
  }
}

interface StackRow {
  name: string;
  nominal: number;
  tolerance: number;
  coefficient: number;
  asymmetric?: boolean;
  plus?: number;
  minus?: number;
  distributionKind?: 'uniform' | 'normal';
  mean?: number;
  sigma?: number;
}
