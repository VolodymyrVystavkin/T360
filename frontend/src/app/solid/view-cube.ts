import {
  AfterViewInit,
  Component,
  ElementRef,
  OnChanges,
  OnDestroy,
  ViewChild,
  computed,
  input,
  output,
  signal,
} from '@angular/core';
import { Color, Quaternion, Vector2 } from 'three';
import { cadTheme } from '../ui/canvas-theme';
import { pickCubeRegion, ProjectedRegion, projectCube } from './view-cube-geometry';
import {
  alignedView,
  cameraInNavigationFrame,
  NavigationFrame,
  navigationFrames,
  viewGroups,
  ViewOrientation,
  viewOrientations,
} from './view-orientations';

@Component({
  selector: 'view-cube',
  template: `
    <div class="panel" role="group" aria-label="ViewCube navigation">
      <canvas
        #cube
        aria-hidden="true"
        (pointermove)="hover($event)"
        (pointerleave)="leave()"
        (click)="pick($event)"
      ></canvas>
      <div class="readout" aria-hidden="true">
        {{ hovered()?.label ?? current()?.label ?? 'Free orbit' }}
      </div>
      <span class="sr-only" role="status">{{ current()?.label ?? 'Free orbit' }}</span>
      <div class="actions">
        <button type="button" title="Fit the model in the home view" (click)="home.emit()">
          Home
        </button>
        <details #views (keydown.escape)="closeMenu(views, $event)">
          <summary title="View orientations and navigation axes">Views</summary>
          <div class="presets">
            <label
              >Orientation
              <select
                aria-label="View orientation"
                #orientation
                (change)="choose(orientation.value)"
              >
                <option value="" [selected]="!current()" disabled>Free orbit</option>
                @for (group of groups; track group.kind) {
                  <optgroup [label]="group.label">
                    @for (view of group.views; track view.id) {
                      <option [value]="view.id" [selected]="current()?.id === view.id">
                        {{ view.label }}
                      </option>
                    }
                  </optgroup>
                }
              </select>
            </label>
            <label
              >Navigation axes
              <select #axes (change)="changeFrame(axes.value)">
                @for (option of frames; track option.id) {
                  <option [value]="option.id" [selected]="frame() === option.id">
                    {{ option.label }}
                  </option>
                }
              </select>
            </label>
          </div>
        </details>
      </div>
    </div>
  `,
  styleUrl: './view-cube.scss',
})
export class ViewCubeComponent implements AfterViewInit, OnChanges, OnDestroy {
  rotation = input.required<Quaternion>();
  frame = input<NavigationFrame>('z-up');
  viewSelected = output<ViewOrientation>();
  frameChanged = output<NavigationFrame>();
  home = output<void>();

  readonly frames = navigationFrames;
  readonly groups = viewGroups.map((group) => ({
    ...group,
    views: viewOrientations.filter((view) => view.kind === group.kind),
  }));
  private readonly localRotation = computed(() =>
    cameraInNavigationFrame(this.rotation(), this.frame()),
  );
  readonly current = computed(() => alignedView(this.localRotation()));
  readonly hovered = signal<ViewOrientation | undefined>(undefined);

  @ViewChild('cube') private canvas!: ElementRef<HTMLCanvasElement>;
  private context?: CanvasRenderingContext2D;
  private observer?: ResizeObserver;
  private pointer?: Vector2;
  private regions: ProjectedRegion[] = [];
  private size = 0;
  private theme = cadTheme();

  ngAfterViewInit() {
    const element = this.canvas.nativeElement;
    this.context = element.getContext('2d') ?? undefined;
    if (!this.context) return;
    this.resize();
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(element);
  }

  ngOnChanges() {
    this.refresh();
  }

  private resize() {
    const element = this.canvas.nativeElement;
    this.size = element.clientWidth;
    if (!this.size || !this.context) return;
    const pixels = Math.max(1, Math.round(this.size * Math.min(window.devicePixelRatio || 1, 2)));
    element.width = pixels;
    element.height = pixels;
    this.context.setTransform(pixels / this.size, 0, 0, pixels / this.size, 0, 0);
    this.refresh();
  }

  private refresh() {
    if (!this.context || !this.size) return;
    this.regions = projectCube(this.localRotation(), this.size);
    this.paint();
  }

  private paint() {
    const ctx = this.context;
    if (!ctx) return;
    const hovered = this.pointer && pickCubeRegion(this.regions, this.pointer);
    this.hovered.set(hovered);
    this.canvas.nativeElement.style.cursor = hovered ? 'pointer' : 'default';
    this.canvas.nativeElement.title = hovered?.label ?? '';
    const selected = this.current()?.id;
    const isHighlighted = (region: ProjectedRegion) =>
      region.view.id === hovered?.id || region.view.id === selected;
    ctx.clearRect(0, 0, this.size, this.size);
    for (const region of [
      ...this.regions.filter((item) => !isHighlighted(item)),
      ...this.regions.filter(isHighlighted),
    ]) {
      const { view, outline, lighting, label } = region;
      const accent =
        view.id === hovered?.id
          ? this.theme.geometry
          : view.id === selected
            ? this.theme.selected
            : null;
      const shade = new Color(view.kind === 'face' ? this.theme.grid : this.theme.background);
      shade.lerp(new Color(accent ?? this.theme.geometry), accent ? 0.42 : 0.07 + lighting * 0.19);
      ctx.beginPath();
      ctx.moveTo(outline[0].x, outline[0].y);
      for (const point of outline.slice(1)) ctx.lineTo(point.x, point.y);
      ctx.closePath();
      ctx.fillStyle = shade.getStyle();
      ctx.strokeStyle = accent ?? '#688093';
      ctx.lineWidth = accent ? 1.5 : 0.8;
      ctx.lineJoin = 'round';
      ctx.fill();
      ctx.stroke();
      if (label) {
        const { center, right, up } = label;
        ctx.save();
        ctx.transform(right.x, right.y, -up.x, -up.y, center.x, center.y);
        ctx.font = `700 ${Math.max(9, this.size * 0.086)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#f6fbff';
        ctx.fillText(view.label.toUpperCase(), 0, 0);
        ctx.restore();
      }
    }
  }

  private pointerPosition(event: MouseEvent) {
    const rect = this.canvas.nativeElement.getBoundingClientRect();
    return new Vector2(
      ((event.clientX - rect.left) * this.size) / rect.width,
      ((event.clientY - rect.top) * this.size) / rect.height,
    );
  }

  hover(event: PointerEvent) {
    if (event.pointerType === 'touch') return;
    this.pointer = this.pointerPosition(event);
    this.paint();
  }

  leave() {
    this.pointer = undefined;
    this.paint();
  }

  pick(event: MouseEvent) {
    const view = pickCubeRegion(this.regions, this.pointerPosition(event));
    if (view) this.viewSelected.emit(view);
  }

  choose(id: string) {
    const view = viewOrientations.find((item) => item.id === id);
    if (view) this.viewSelected.emit(view);
  }

  changeFrame(id: string) {
    const frame = navigationFrames.find((option) => option.id === id);
    if (frame) this.frameChanged.emit(frame.id);
  }

  closeMenu(details: HTMLDetailsElement, event: Event) {
    if (!details.open) return;
    event.preventDefault();
    details.open = false;
    details.querySelector('summary')?.focus();
  }

  ngOnDestroy() {
    this.observer?.disconnect();
  }
}
