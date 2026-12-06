import {
  Component,
  ElementRef,
  HostListener,
  inject,
  model,
  signal,
  viewChild,
} from '@angular/core';
import { UiIcon } from '../ui/icon';
import {
  defaultViewportDisplay,
  isGridSpacing,
  ViewportDisplayOptions,
} from './viewport-display-settings';

type VisibilityOption =
  'showGrid' | 'showAxes' | 'showOrigin' | 'showIndicator' | 'showSketches' | 'adaptiveSpacing';

@Component({
  selector: 't360-viewport-display',
  imports: [UiIcon],
  templateUrl: './viewport-display.html',
  styleUrl: './viewport-display.scss',
})
export class ViewportDisplay {
  readonly settings = model<ViewportDisplayOptions>(defaultViewportDisplay);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly menu = viewChild.required<ElementRef<HTMLDetailsElement>>('menu');

  protected readonly visibilityOptions = [
    { key: 'showGrid', label: 'Show Grid' },
    { key: 'showAxes', label: 'Show Axes' },
    { key: 'showOrigin', label: 'Show Origin' },
    { key: 'showIndicator', label: 'Show Axis Indicator' },
    { key: 'showSketches', label: 'Show Committed Sketches' },
  ] as const;
  protected readonly invalid = signal({ minor: false, major: false });

  protected setVisibility(option: VisibilityOption, checked: boolean) {
    this.settings.update((current) => ({ ...current, [option]: checked }));
  }

  protected setSketchBodies(value: string) {
    if (value === 'muted' || value === 'solid' || value === 'hidden')
      this.settings.update((current) => ({ ...current, sketchBodies: value }));
  }

  protected applySpacing(event: Event, minor: HTMLInputElement, major: HTMLInputElement) {
    event.preventDefault();
    const minorSpacing = minor.valueAsNumber;
    const majorSpacing = major.valueAsNumber;
    const invalid = { minor: !isGridSpacing(minorSpacing), major: !isGridSpacing(majorSpacing) };
    this.invalid.set(invalid);
    if (invalid.minor || invalid.major) {
      (invalid.minor ? minor : major).focus();
      return;
    }
    this.settings.update((current) => ({ ...current, minorSpacing, majorSpacing }));
  }

  protected dismiss(event: Event, details: HTMLDetailsElement, summary: HTMLElement) {
    if (!details.open) return;
    event.preventDefault();
    event.stopPropagation();
    details.open = false;
    summary.focus();
  }

  @HostListener('document:pointerdown', ['$event'])
  protected closeOnOutsidePress(event: PointerEvent) {
    this.closeIfOutside(event.target);
  }

  @HostListener('focusout', ['$event'])
  protected closeOnFocusLeave(event: FocusEvent) {
    if (event.relatedTarget) this.closeIfOutside(event.relatedTarget);
  }

  private closeIfOutside(target: EventTarget | null) {
    const menu = this.menu().nativeElement;
    if (menu.open && target instanceof Node && !this.host.nativeElement.contains(target)) {
      menu.open = false;
    }
  }
}
