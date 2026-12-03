import { DOCUMENT } from '@angular/common';
import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
} from '@angular/core';
import { Meta } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import { hasVerifiedAccess } from '../accounts/guards';
import { AccountSession } from '../accounts/session';
import { CadPreview } from './cad-preview';
import { ClearanceDemo } from './clearance-demo';
import { EngineeringFigure, FigureKind } from './engineering-figure';
import { LandingFooter } from './landing-footer';
import { LandingFormats } from './landing-formats';
import { LandingHeader } from './landing-header';
import { LandingWorkflow } from './landing-workflow';

const description =
  'Create, model and analyze. T360 brings browser-based CAD, dimensional drawings and engineering tolerance analysis into one workspace.';

@Component({
  selector: 't360-landing',
  imports: [
    RouterLink,
    LandingHeader,
    CadPreview,
    ClearanceDemo,
    EngineeringFigure,
    LandingWorkflow,
    LandingFooter,
    LandingFormats,
  ],
  templateUrl: './landing.html',
  styleUrl: './landing.scss',
})
export class LandingPage {
  private readonly session = inject(AccountSession);
  readonly signedIn = computed(() => hasVerifiedAccess(this.session));
  readonly terms = computed(() => this.session.config()?.terms_url);
  readonly introduction = [
    {
      title: 'Design without complexity',
      text: 'Create constrained sketches and build solid features in the browser, with tools for precise engineering geometry.',
    },
    {
      title: 'Understand every dimension',
      text: 'Connect measurements and tolerance bounds to the geometry that defines the fit.',
    },
    {
      title: 'Build with confidence',
      text: 'Compare variation against your requirements and keep the assumptions and results with the project.',
    },
  ];
  readonly features: readonly {
    id: string;
    label: string;
    title: string;
    description: string;
    figure: FigureKind;
    points: readonly { id?: string; text: string }[];
  }[] = [
    {
      id: 'sketching',
      label: 'Parametric sketching',
      title: 'Turn your ideas into engineering geometry.',
      description:
        'Build a sketch around the relationships that matter. Adjust a driving value and solve the connected geometry.',
      figure: 'sketch',
      points: [
        { text: 'Draw and edit lines, circles, arcs and closed profiles.' },
        { text: 'Place geometry by exact coordinates and snap to existing features.' },
        { text: 'Apply geometric constraints and supported driving dimensions.' },
      ],
    },
    {
      id: 'modeling',
      label: '3D modeling',
      title: 'Bring geometry into the third dimension.',
      description:
        'Turn closed sketches into solids and build up a feature history as the part evolves.',
      figure: 'model',
      points: [
        {
          text: 'Extrude or revolve profiles, create through-holes and combine solids with Boolean operations.',
        },
        { text: 'Inspect geometry with orbit controls, orthographic views and the ViewCube.' },
        { text: 'Import STEP solids for inspection and export solids built in T360.' },
      ],
    },
    {
      id: 'analysis',
      label: 'Tolerance analysis',
      title: 'Precision goes beyond geometry.',
      description:
        'Evaluate a signed dimensional stack or study how manufacturing variation changes a clearance in your sketch.',
      figure: 'analysis',
      points: [
        { text: 'Compare worst-case bounds and root-sum-square (RSS) tolerance indices.' },
        {
          id: 'monte-carlo',
          text: 'Run seeded Monte Carlo studies with explicit distributions and estimate yield against your specification.',
        },
        {
          id: 'analysis-reports',
          text: 'Review geometry-linked measurements and export report data with its assumptions and results.',
        },
      ],
    },
    {
      id: 'gdt',
      label: 'GD&T and dimensional engineering',
      title: 'Connect design intent to manufacturing requirements.',
      description:
        'Keep dimensional records tied to the sketch geometry they describe, with reference dimensions that follow geometry edits.',
      figure: 'gdt',
      points: [
        {
          id: 'drawings',
          text: 'Document sizes, distances and angles with drawing dimensions and explicit tolerances.',
        },
        { text: 'Attach datum references and feature control frames to supported geometry.' },
        {
          text: 'Validate record structure and links. Full ASME Y14.5 conformance checking is future work.',
        },
      ],
    },
  ];
  readonly audiences = [
    {
      id: 'mechanical',
      title: 'Mechanical engineering',
      text: 'Model parts and evaluate their critical fits and clearances.',
    },
    {
      id: 'manufacturing',
      title: 'Manufacturing engineering',
      text: 'Compare machining tolerances against dimensional stack limits.',
    },
    {
      id: 'product-design',
      title: 'Product design',
      text: 'Develop geometry from concept sketches and review solid features.',
    },
    {
      id: 'quality',
      title: 'Quality engineering',
      text: 'Review linked dimensions, study assumptions and simulated outcomes.',
    },
    {
      id: 'education',
      title: 'Engineering education',
      text: 'Explore how a nominal dimension and its variation affect a requirement.',
    },
  ];

  constructor() {
    const element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const destroy = inject(DestroyRef);
    const document = inject(DOCUMENT);
    const meta = inject(Meta);
    afterNextRender(() => {
      void this.session.ensureLoaded();
      const origin = document.location.origin;
      meta.updateTag({ name: 'description', content: description });
      meta.updateTag({ property: 'og:url', content: `${origin}/` });
      meta.updateTag({ property: 'og:image', content: `${origin}/landing/hero-bearing.webp` });

      // Smooth navigation uses native anchors, including when a section is opened directly.
      const fragment = document.location.hash.slice(1);
      const target = fragment && document.getElementById(fragment);
      if (target && element.contains(target)) target.scrollIntoView?.({ behavior: 'instant' });

      const reduced =
        document.documentElement.dataset['motion'] === 'reduced' ||
        document.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (reduced || typeof IntersectionObserver === 'undefined') return;
      const observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            entry.target.classList.add('revealed');
            observer.unobserve(entry.target);
          }
        },
        { threshold: 0.12 },
      );
      element.querySelectorAll('.reveal').forEach((section) => observer.observe(section));
      destroy.onDestroy(() => observer.disconnect());
    });
  }
}
