export interface ViewportDisplayOptions {
  readonly showGrid: boolean;
  readonly showAxes: boolean;
  readonly showOrigin: boolean;
  readonly showIndicator: boolean;
  readonly showSketches: boolean;
  readonly sketchBodies: 'muted' | 'solid' | 'hidden';
  /** Spacings are in millimeters, the unit of the solid viewport and kernel. */
  readonly minorSpacing: number;
  readonly majorSpacing: number;
  readonly adaptiveSpacing: boolean;
}

export const defaultViewportDisplay: ViewportDisplayOptions = {
  showGrid: true,
  showAxes: true,
  showOrigin: true,
  showIndicator: true,
  showSketches: true,
  sketchBodies: 'solid',
  minorSpacing: 10,
  majorSpacing: 50,
  adaptiveSpacing: true,
};

export function isGridSpacing(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}
