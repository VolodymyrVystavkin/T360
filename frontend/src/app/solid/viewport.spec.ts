import { TestBed } from '@angular/core/testing';
import { OrthographicCamera, PerspectiveCamera, Raycaster, Vector3 } from 'three';
import type { Point } from '../dxf/model';
import { UiPreferences } from '../ui/preferences';
import { ModelResult, Pick } from './model';
import { defaultViewportDisplay } from './viewport-display-settings';
import { SOLID_VIEWPORT_RENDERER, SolidViewport } from './viewport';
import type { SketchViewportFrame } from './viewport-controls';

const render = vi.fn();
const setSize = vi.fn();
const setPixelRatio = vi.fn();
const dispose = vi.fn();

const part: ModelResult = {
  drawing_id: 'drawing',
  revision: 1,
  kernel: 'Open CASCADE',
  unit: 'mm',
  display_id: 'part',
  tessellation_tolerance: 0.1,
  faces: [],
  edges: [],
  features: [
    {
      id: 'part',
      kind: 'extrude',
      parent_ids: [],
      entity_ids: [],
      volumes: 1,
      volume: 1000,
      surface_area: 600,
      minimum: [249, -81.2, 0],
      maximum: [259, -71.2, 10],
    },
  ],
};

function expectPoint(actual: Point | null, [x, y]: Point) {
  expect(actual?.[0]).toBeCloseTo(x, 8);
  expect(actual?.[1]).toBeCloseTo(y, 8);
}

describe('solid viewport references', () => {
  let width: number;
  let height: number;
  let viewportResize: ResizeObserverCallback;

  beforeEach(() => {
    render.mockClear();
    setSize.mockClear();
    setPixelRatio.mockClear();
    dispose.mockClear();
    width = 800;
    height = 600;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly resized: ResizeObserverCallback) {}
        observe(target: HTMLElement) {
          if (target.classList.contains('canvas')) viewportResize = this.resized;
        }
        disconnect() {}
      },
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => height);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SOLID_VIEWPORT_RENDERER,
          useValue: () => ({
            domElement: document.createElement('canvas'),
            render,
            setSize,
            setPixelRatio,
            dispose,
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

  it('projects inch coordinates on world XY over a rebased solid and preserves the zoom anchor', () => {
    const fixture = TestBed.createComponent(SolidViewport);
    fixture.componentRef.setInput('model', part);
    fixture.componentRef.setInput('interaction', 'sketch');
    fixture.componentRef.setInput('sketchUnits', 'in');
    fixture.detectChanges();
    const viewport = fixture.componentInstance;
    viewport.fitSketch({ minimum: [9, -4], maximum: [11, -2] });
    const camera = render.mock.lastCall![1] as OrthographicCamera;
    const origin = new Vector3(254, -76.2, 5);
    const point: Point = [10.2, -2.7];
    const projected = new Vector3(point[0] * 25.4, point[1] * 25.4, 0).sub(origin).project(camera);
    const screen: Point = [(projected.x + 1) * width / 2, (1 - projected.y) * height / 2];
    expect(camera).toBeInstanceOf(OrthographicCamera);
    expectPoint(viewport.planeToScreen(point), screen);
    expectPoint(viewport.screenToPlane(screen), point);

    viewport.zoomBy(1.5, screen);
    expectPoint(viewport.planeToScreen(point), screen);
    viewport.panBy([25, -14]);
    expectPoint(viewport.planeToScreen(point), [screen[0] + 25, screen[1] - 14]);
    expectPoint(viewport.screenToPlane([screen[0] + 25, screen[1] - 14]), point);
  });

  it('retains both camera poses and the Three.js scene through Sketch and model replay', () => {
    const fixture = TestBed.createComponent(SolidViewport);
    fixture.componentRef.setInput('model', part);
    fixture.detectChanges();
    const viewport = fixture.componentInstance;
    viewport.projection(true);
    viewport.view('right');
    viewport.orbitBy(0.3, -0.15);
    viewport.panBy([-22, 13]);
    viewport.zoomBy(1.3);
    const modelCamera = viewport.saveCamera();
    const scene = render.mock.lastCall![0];
    const canvas = viewport.host.nativeElement.querySelector('canvas');

    fixture.componentRef.setInput('interaction', 'sketch');
    fixture.detectChanges();
    expect(viewport.currentView()?.id).toBe('top');
    viewport.panBy([70, -30]);
    viewport.zoomBy(1.2);
    const sketchCamera = viewport.saveCamera();
    fixture.componentRef.setInput('interaction', 'model');
    fixture.detectChanges();
    fixture.componentRef.setInput('model', {
      ...part, revision: 2,
      features: [{ ...part.features[0], minimum: [248, -80, 0], maximum: [260, -72, 12] }],
    });
    fixture.detectChanges();
    const restored = viewport.saveCamera();
    expect(restored).toEqual({
      ...modelCamera,
      position: modelCamera.position.map(value => expect.closeTo(value, 10)),
      target: modelCamera.target.map(value => expect.closeTo(value, 10)),
    });
    expect(render.mock.lastCall![0]).toBe(scene);
    expect(viewport.host.nativeElement.querySelector('canvas')).toBe(canvas);
    expect(dispose).not.toHaveBeenCalled();

    viewport.home(false);
    expect(viewport.saveCamera()).not.toEqual(restored);
    viewport.restoreCamera(restored);
    expect(viewport.saveCamera()).toEqual(restored);
    fixture.componentRef.setInput('interaction', 'sketch');
    fixture.detectChanges();
    expect(viewport.saveCamera()).toEqual(sketchCamera);
    fixture.destroy();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('gives Sketch exclusive pointer input and resumes 3D picking and orbit in Model', () => {
    const fixture = TestBed.createComponent(SolidViewport);
    fixture.componentRef.setInput('model', part);
    fixture.detectChanges();
    const viewport = fixture.componentInstance;
    const canvas = viewport.host.nativeElement.querySelector('canvas')!;
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, width, height));
    const pick = vi.fn();
    viewport.selected.subscribe(pick);
    const click = { button: 0, clientX: 400, clientY: 300 } as PointerEvent;
    viewport.begin(click);

    fixture.componentRef.setInput('interaction', 'sketch');
    fixture.detectChanges();
    expect(viewport.host.nativeElement.inert).toBe(true);
    expect(viewport.sketchSurface.hidden).toBe(false);
    const aligned = viewport.saveCamera();
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
    viewport.orbitBy(0.4, 0.3);
    viewport.view('right');
    viewport.begin(click);
    viewport.pick(click);
    expect(viewport.saveCamera()).toEqual(aligned);
    expect(pick).not.toHaveBeenCalled();

    fixture.componentRef.setInput('interaction', 'model');
    fixture.detectChanges();
    expect(viewport.sketchSurface.hidden).toBe(true);
    viewport.pick(click);
    expect(pick).not.toHaveBeenCalled();
    viewport.begin(click);
    viewport.pick(click);
    expect(pick).toHaveBeenCalledOnce();
    const restored = viewport.saveCamera();
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
    expect(viewport.saveCamera()).not.toEqual(restored);
  });

  it('publishes a shared CSS size and backing pixel ratio while keeping the XY center fixed', () => {
    vi.stubGlobal('devicePixelRatio', 1.25);
    const resolution = new EventTarget();
    vi.stubGlobal('matchMedia', () => resolution);
    const fixture = TestBed.createComponent(SolidViewport);
    fixture.componentRef.setInput('interaction', 'sketch');
    fixture.detectChanges();
    const viewport = fixture.componentInstance;
    let frame!: SketchViewportFrame;
    viewport.sketchFrames.subscribe((size) => { frame = size; });
    const center = viewport.screenToPlane([width / 2, height / 2])!;
    const scale = frame.pixelsPerUnit;
    expect(setSize).toHaveBeenLastCalledWith(800, 600);
    expect(setPixelRatio).toHaveBeenLastCalledWith(1.25);
    expect(frame).toMatchObject({ width: 800, height: 600, pixelRatio: 1.25 });

    width = 660;
    height = 480;
    viewportResize([], {} as ResizeObserver);
    expect(setSize).toHaveBeenLastCalledWith(660, 480);
    expect(frame).toMatchObject({ width: 660, height: 480, pixelRatio: 1.25 });
    expect(frame.pixelsPerUnit).toBeCloseTo(scale * 480 / 600);
    expectPoint(viewport.planeToScreen(center), [330, 240]);

    vi.stubGlobal('devicePixelRatio', 3);
    resolution.dispatchEvent(new Event('change'));
    expect(setPixelRatio).toHaveBeenLastCalledWith(2);
    expect(frame).toMatchObject({ width: 660, height: 480, pixelRatio: 2 });
    expectPoint(viewport.planeToScreen(center), [330, 240]);
  });
});
