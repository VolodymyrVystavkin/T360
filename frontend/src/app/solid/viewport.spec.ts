import { TestBed } from '@angular/core/testing';
import { OrthographicCamera, PerspectiveCamera, Raycaster, Vector3 } from 'three';
import { UiPreferences } from '../ui/preferences';
import { ModelResult, Pick } from './model';
import { defaultViewportDisplay } from './viewport-display-settings';
import { SOLID_VIEWPORT_RENDERER, SolidViewport } from './viewport';

const render = vi.fn();

describe('solid viewport references', () => {
  beforeEach(() => {
    render.mockClear();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SOLID_VIEWPORT_RENDERER,
          useValue: () => ({
            domElement: document.createElement('canvas'),
            render,
            setSize() {},
            setPixelRatio() {},
            dispose() {},
          }),
        },
      ],
    });
    TestBed.inject(UiPreferences).reduceMotion.set(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('navigates an empty scene in both projections and toggles references independently', () => {
    const fixture = TestBed.createComponent(SolidViewport);
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    const viewport = fixture.componentInstance;
    const projection = () => render.mock.lastCall![1] as PerspectiveCamera | OrthographicCamera;
    const origin = element.querySelector<HTMLElement>('[data-axis="origin"]')!;
    expect(origin.textContent?.trim()).toBe('(0, 0, 0)');
    expect(Number.parseFloat(origin.style.left)).toBeCloseTo(400);
    expect(Number.parseFloat(origin.style.top)).toBeCloseTo(300);
    expect(element.querySelector('t360-orientation-indicator')).not.toBeNull();
    expect(projection()).toBeInstanceOf(PerspectiveCamera);

    const cameraOut = () => new Vector3(0, 0, 1).applyQuaternion(projection().quaternion);
    viewport.view('top');
    fixture.detectChanges();
    expect(cameraOut().distanceTo(new Vector3(0, 0, 1))).toBeLessThan(1e-10);
    expect(element.querySelector<HTMLSelectElement>('[aria-label="View orientation"]')?.value).toBe(
      'top',
    );
    viewport.projection(true);
    expect(projection()).toBeInstanceOf(OrthographicCamera);
    expect(cameraOut().distanceTo(new Vector3(0, 0, 1))).toBeLessThan(1e-10);

    fixture.componentRef.setInput('display', {
      ...defaultViewportDisplay,
      showAxes: false,
      showIndicator: false,
    });
    fixture.detectChanges();
    expect(element.querySelectorAll('.reference-labels [data-axis]')).toHaveLength(1);
    expect(element.querySelector('[data-axis="origin"]')).not.toBeNull();
    expect(element.querySelector('t360-orientation-indicator')).toBeNull();
  });

  it('keeps visible references out of CAD raycasts and camera fit', () => {
    const fixture = TestBed.createComponent(SolidViewport);
    const model: ModelResult = {
      drawing_id: null,
      revision: null,
      kernel: 'Open CASCADE',
      unit: 'mm',
      display_id: 'part',
      tessellation_tolerance: 0.1,
      faces: [],
      edges: [],
      features: [
        {
          id: 'part',
          kind: 'step',
          parent_ids: [],
          entity_ids: [],
          volumes: 1,
          volume: 1000,
          surface_area: 600,
          minimum: [95, -5, -5],
          maximum: [105, 5, 5],
        },
      ],
    };
    fixture.componentRef.setInput('model', model);
    fixture.detectChanges();
    const viewport = fixture.componentInstance;
    const camera = render.mock.lastCall![1] as PerspectiveCamera;
    const fitDistance = (Math.sqrt(300) * 3.3) / 2;
    expect(camera.position.length()).toBeCloseTo(fitDistance);

    const intersect = vi.spyOn(Raycaster.prototype, 'intersectObjects');
    const picks: (Pick | null)[] = [];
    viewport.selected.subscribe((pick) => picks.push(pick));
    const canvas = fixture.nativeElement.querySelector('.canvas canvas') as HTMLCanvasElement;
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 600));
    const click = { button: 0, clientX: 400, clientY: 300 } as PointerEvent;
    viewport.begin(click);
    viewport.pick(click);
    expect(intersect.mock.lastCall?.[0]).toEqual([]);
    expect(picks).toEqual([null]);
  });
});
