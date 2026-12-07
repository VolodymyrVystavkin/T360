import { TestBed } from '@angular/core/testing';
import { Mesh, OrthographicCamera, PerspectiveCamera, Raycaster, Scene, Vector3 } from 'three';
import { makeAnnotation } from '../dxf/annotations';
import { ANNOTATION_LAYER, emptySketch, newEntity, type Point } from '../dxf/model';
import { UiPreferences } from '../ui/preferences';
import { ModelResult, Pick } from './model';
import { defaultViewportDisplay } from './viewport-display-settings';
import { SOLID_VIEWPORT_RENDERER, SolidViewport } from './viewport';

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
    expect(projection()).toBeInstanceOf(OrthographicCamera);
    expect(cameraOut().distanceTo(new Vector3(0, 0, 1))).toBeLessThan(1e-10);
    expect(element.querySelector<HTMLSelectElement>('[aria-label="View orientation"]')?.value).toBe(
      'top',
    );
    for (const orientation of ['bottom', 'front', 'back', 'right', 'left'] as const) {
      viewport.view(orientation);
      expect(viewport.currentView()?.id).toBe(orientation);
    }
    viewport.projection(false);
    expect(projection()).toBeInstanceOf(PerspectiveCamera);
    viewport.orbitBy(0.2, -0.17);
    expect(viewport.currentView()).toBeUndefined();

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

  it('renders native sketches and selectable XY beside the same solid body and disposes display buffers', () => {
    const fixture = TestBed.createComponent(SolidViewport);
    const sketch = emptySketch();
    const line = newEntity('line', [[1, 2], [3, 4]]);
    const circle = newEntity('circle', [[6, 6]], 3);
    circle.construction = true;
    sketch.entities = [line, circle];
    const other = emptySketch();
    const first = { name: 'First', sketch, visible: true };
    const second = { name: 'Second', sketch: other, visible: false };
    fixture.componentRef.setInput('committedSketches', [first, second]);
    fixture.componentRef.setInput('activeSketchId', sketch.drawing_id);
    fixture.componentRef.setInput('model', {
      ...part, faces: [{ id: 'face', points: [[249, -78, 0], [259, -78, 0], [249, -72, 0]], triangles: [[0, 1, 2]] }],
    });
    fixture.detectChanges();
    const viewport = fixture.componentInstance;
    const scene = render.mock.lastCall![0] as Scene;
    const canvas = viewport.host.nativeElement.querySelector('canvas')!;
    const solid = scene.getObjectByName('Solid bodies')!.children[0] as Mesh;
    const committed = scene.getObjectByName('Committed sketches')!;
    expect(committed.children).toHaveLength(2);
    const [original, independent] = committed.children;
    expect(original.children).toHaveLength(2);
    expect(original.visible).toBe(true);
    expect(independent.visible).toBe(false);

    const plane = vi.fn();
    viewport.planeSelected.subscribe(plane);
    fixture.componentRef.setInput('interaction', 'select-sketch-plane');
    fixture.detectChanges();
    viewport.view('top');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 600));
    const xy = viewport.planeToScreen([0, 0]);
    const press = { button: 0, clientX: xy[0], clientY: xy[1] } as PointerEvent;
    viewport.begin(press);
    viewport.pick(press);
    expect(plane).toHaveBeenCalledWith('XY');

    fixture.componentRef.setInput('interaction', 'sketch');
    fixture.detectChanges();
    viewport.drawActiveSketch({ sketch, selected: line.id, selectionIds: [], start: null });
    expect(render.mock.lastCall![0]).toBe(scene);
    expect(viewport.host.nativeElement.querySelector('canvas')).toBe(canvas);
    expect(scene.getObjectByName('Solid bodies')!.children[0]).toBe(solid);
    expect(solid.material).toMatchObject({ transparent: false, opacity: 1 });
    expect(committed.children[0]).toBe(original);
    expect(original.visible).toBe(false);
    expect(scene.getObjectByName('Construction geometry')!.children).toHaveLength(1);
    fixture.componentRef.setInput('display', { ...defaultViewportDisplay, sketchBodies: 'muted' });
    fixture.detectChanges();
    expect(solid.material).toMatchObject({ transparent: true, opacity: 0.34 });
    const selected = scene.getObjectByName('Sketch selections')!.children[0] as Mesh;
    const cleanup = vi.spyOn(selected.geometry, 'dispose');
    fixture.componentRef.setInput('interaction', 'model');
    fixture.detectChanges();
    expect(cleanup).toHaveBeenCalledOnce();
    expect(committed.children).toHaveLength(2);
    expect(original.visible).toBe(true);
    fixture.componentRef.setInput('committedSketches', [{ ...second, visible: true }]);
    fixture.detectChanges();
    expect(committed.children).toEqual([independent]);
    expect(independent.visible).toBe(true);
  });

  it('dispatches native sketch picks and window gestures from the same canvas', () => {
    const fixture = TestBed.createComponent(SolidViewport);
    const sketch = emptySketch();
    const line = newEntity('line', [[0, 0], [10, 0]]);
    sketch.entities = [line];
    fixture.componentRef.setInput('interaction', 'sketch');
    fixture.detectChanges();
    const viewport = fixture.componentInstance;
    viewport.drawActiveSketch({ sketch, selected: '', selectionIds: [], start: null });
    const input = {
      click: vi.fn(), pointerDown: vi.fn(), pointerUp: vi.fn(), pointerMove: vi.fn(),
      pointerLeave: vi.fn(), contextMenu: vi.fn(),
    };
    viewport.attachSketch(input);
    fixture.detectChanges();
    const host = viewport.host.nativeElement;
    const canvas = host.querySelector('canvas')!;
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 600));
    const emit = (type: string, clientX: number, clientY: number) => host.dispatchEvent(
      new PointerEvent(type, { clientX, clientY, pointerId: 1, button: 0, bubbles: true }),
    );
    const [x, y] = viewport.planeToScreen([5, 0]);
    emit('pointerdown', x, y + 4);
    emit('pointerup', x, y + 4);
    expect(input.click).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ entityId: line.id }));
    emit('pointerdown', x + 50, y + 50);
    emit('pointermove', x - 50, y - 50);
    emit('pointerup', x - 50, y - 50);
    expect(input.pointerDown.mock.lastCall?.[0]).toMatchObject({ background: true });
    expect(input.pointerUp).toHaveBeenCalledTimes(2);
    expect(input.click).toHaveBeenCalledOnce();

    viewport.setSketchTool('pan');
    const camera = viewport.saveCamera();
    emit('pointerdown', x, y);
    emit('pointermove', x + 60, y + 20);
    emit('pointerup', x + 60, y + 20);
    expect(viewport.saveCamera().target).not.toEqual(camera.target);
    expect(viewport.saveCamera().rotation).toEqual(camera.rotation);
    expect(input.click).toHaveBeenCalledOnce();
  });

  it('projects native dimensions, constraints and GD&T and submits one plane-local annotation drag', () => {
    const fixture = TestBed.createComponent(SolidViewport);
    const sketch = emptySketch();
    const circle = newEntity('circle', [[0, 0]], 5);
    sketch.entities = [circle];
    const dimension = makeAnnotation('diameter', [circle.id], sketch, 'manual')!;
    sketch.annotations = [dimension];
    sketch.constraints = [{ id: 'size', kind: 'radius', refs: [{ entity_id: circle.id }], value: 5 }];
    sketch.gdt = [{ id: 'datum', kind: 'datum', label: 'A', entity_id: circle.id }];
    fixture.componentRef.setInput('interaction', 'sketch');
    fixture.detectChanges();
    const viewport = fixture.componentInstance;
    viewport.attachSketch({
      click: vi.fn(), pointerDown: vi.fn(), pointerUp: vi.fn(), pointerMove: vi.fn(),
      pointerLeave: vi.fn(), contextMenu: vi.fn(),
    });
    const moveAnnotation = vi.fn();
    const drawing = { sketch, selected: '', selectionIds: [], start: null, moveAnnotation };
    viewport.drawActiveSketch(drawing);
    fixture.detectChanges();
    const scene = render.mock.lastCall![0] as Scene;
    expect(scene.getObjectByName('Sketch dimensions')!.children.length).toBeGreaterThan(0);
    expect(scene.getObjectByName('Sketch constraints')!.children.length).toBeGreaterThan(0);
    expect(scene.getObjectByName('Engineering annotations')!.children.length).toBeGreaterThan(0);
    const label = fixture.nativeElement.querySelector('button[data-annotation]') as HTMLButtonElement;
    expect(label.textContent).toContain('10');
    expect(fixture.nativeElement.querySelector('.sketch-label.engineering').textContent.trim()).toBe('A');
    expect(fixture.nativeElement.querySelector('.sketch-label.constraint').textContent.trim()).toBe('Radius');
    const [x, y] = viewport.planeToScreen(dimension.placement.position);
    const pixel = viewport.pixelsPerUnit;
    const canvas = viewport.host.nativeElement.querySelector('canvas')!;
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 600));
    const drag = (type: string, dx: number, dy: number) => label.dispatchEvent(new PointerEvent(type, {
      button: 0, clientX: x + dx * pixel, clientY: y + dy * pixel, pointerId: 1,
    }));
    drag('pointerdown', 0, 0);
    drag('pointermove', 5, 2);
    expect(moveAnnotation).not.toHaveBeenCalled();
    drag('pointerup', 5, 2);
    expect(moveAnnotation).toHaveBeenCalledOnce();
    expect(moveAnnotation.mock.lastCall?.[0]).toBe(dimension.id);
    expectPoint(moveAnnotation.mock.lastCall?.[1], [5, -2]);

    viewport.drawActiveSketch({ ...drawing, sketch: { ...sketch, hidden_layers: [ANNOTATION_LAYER] } });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('button[data-annotation]')).toBeNull();
    expect(scene.getObjectByName('Sketch dimensions')!.children).toHaveLength(0);
    expect(scene.getObjectByName('Engineering annotations')!.children).toHaveLength(0);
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
    expect(viewport.host.nativeElement.querySelectorAll('canvas')).toHaveLength(1);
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
    expect(viewport.host.nativeElement.inert).toBe(false);
    viewport.pick(click);
    expect(pick).not.toHaveBeenCalled();
    viewport.begin(click);
    viewport.pick(click);
    expect(pick).toHaveBeenCalledOnce();
    const restored = viewport.saveCamera();
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
    expect(viewport.saveCamera()).not.toEqual(restored);
  });

  it('resizes the single renderer and backing pixel ratio while keeping the XY center fixed', () => {
    vi.stubGlobal('devicePixelRatio', 1.25);
    const resolution = new EventTarget();
    vi.stubGlobal('matchMedia', () => resolution);
    const fixture = TestBed.createComponent(SolidViewport);
    fixture.componentRef.setInput('interaction', 'sketch');
    fixture.detectChanges();
    const viewport = fixture.componentInstance;
    const center = viewport.screenToPlane([width / 2, height / 2])!;
    const scale = viewport.pixelsPerUnit;
    expect(setSize).toHaveBeenLastCalledWith(800, 600);
    expect(setPixelRatio).toHaveBeenLastCalledWith(1.25);

    width = 660;
    height = 480;
    viewportResize([], {} as ResizeObserver);
    expect(setSize).toHaveBeenLastCalledWith(660, 480);
    expect(viewport.pixelsPerUnit).toBeCloseTo(scale * 480 / 600);
    expectPoint(viewport.planeToScreen(center), [330, 240]);

    vi.stubGlobal('devicePixelRatio', 3);
    resolution.dispatchEvent(new Event('change'));
    expect(setPixelRatio).toHaveBeenLastCalledWith(2);
    expectPoint(viewport.planeToScreen(center), [330, 240]);
  });
});
