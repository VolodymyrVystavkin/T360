import { TestBed } from '@angular/core/testing';
import { SolidModelBrowser } from './model-browser';
import { ModelResult, SolidFeature } from './model';
import { SolidProperties } from './solid-properties';

const features: SolidFeature[] = [
  { id: 'base', kind: 'extrude', boundary_id: 'outline', depth: 8, hole_ids: [] },
  { id: 'cut', kind: 'hole', base_id: 'base', circle_id: 'circle' },
];

const result: ModelResult = {
  drawing_id: 'drawing',
  revision: 1,
  display_id: 'cut',
  kernel: 'Open CASCADE',
  unit: 'mm',
  tessellation_tolerance: 0.1,
  features: [
    {
      id: 'cut',
      kind: 'hole',
      parent_ids: ['base'],
      entity_ids: ['outline', 'circle'],
      volumes: 1,
      volume: 400,
      surface_area: 240,
      minimum: [12, 9, 3],
      maximum: [22, 19, 11],
    },
  ],
  faces: [{ id: 'face', area: 52, points: [], triangles: [] }],
  edges: [{ id: 'edge', length: 9, points: [] }],
};

describe('3D workspace panels', () => {
  it('keeps history ordered, identifies the displayed solid and emits only real browser actions', () => {
    const fixture = TestBed.createComponent(SolidModelBrowser);
    const browser = fixture.componentInstance;
    const select = vi.fn();
    const remove = vi.fn();
    browser.featureSelected.subscribe(select);
    browser.removeLastFeature.subscribe(remove);
    fixture.componentRef.setInput('drawingName', 'Plate');
    fixture.componentRef.setInput('features', features);
    fixture.componentRef.setInput('model', result);
    fixture.detectChanges();

    const root: HTMLElement = fixture.nativeElement;
    const rows = Array.from(root.querySelectorAll<HTMLButtonElement>('ol button'));
    expect(rows.map((row) => row.textContent?.trim())).toEqual(['Extrude 1', 'Through hole 2']);
    expect(rows[1].getAttribute('aria-current')).toBe('true');
    rows[0].click();
    root.querySelector<HTMLButtonElement>('.remove')!.click();
    expect(select).toHaveBeenCalledWith('base');
    expect(remove).toHaveBeenCalledOnce();

    fixture.componentRef.setInput('model', { ...result, drawing_id: null, display_id: 'step' });
    fixture.componentRef.setInput('busy', true);
    fixture.detectChanges();
    expect(root.querySelector<HTMLElement>('[aria-current="true"]')?.textContent?.trim()).toBe(
      'Imported STEP solid',
    );
    expect(rows[0].disabled).toBe(true);
    expect(root.querySelector<HTMLButtonElement>('.remove')?.disabled).toBe(true);
  });

  it('shows kernel measurements, extents and source IDs and switches the topology measurement with selection', () => {
    const fixture = TestBed.createComponent(SolidProperties);
    fixture.componentRef.setInput('model', result);
    fixture.componentRef.setInput('selection', { kind: 'face', id: 'face' });
    fixture.detectChanges();

    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('[aria-label="Selection"]')?.textContent).toContain('52 mm²');
    const values = root.querySelector('[aria-label="Solid measurements"]')?.textContent;
    expect(values).toContain('400 mm³');
    expect(values).toContain('10 × 10 × 8 mm');
    expect(Array.from(root.querySelectorAll('code'), (item) => item.textContent)).toEqual([
      'base',
      'outline',
      'circle',
    ]);

    fixture.componentRef.setInput('selection', { kind: 'edge', id: 'edge' });
    fixture.detectChanges();
    expect(root.querySelector('[aria-label="Selection"]')?.textContent).toContain('9 mm');
    expect(root.querySelector('[aria-label="Selection"]')?.textContent).not.toContain('52 mm²');
  });
});
