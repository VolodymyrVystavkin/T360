import { TestBed } from '@angular/core/testing';
import { calculateClearances, ClearanceDemo } from './clearance-demo';

const plate = { width: 120, height: 80, diameter: 40, centerX: 60, centerY: 40 };

describe('Public plate clearance demo', () => {
  it('computes all four side clearances and the minimum for the centered hole', () => {
    expect(calculateClearances(plate)).toEqual({
      left: 40,
      right: 40,
      bottom: 20,
      top: 20,
      minimum: 20,
      status: 'contained',
    });
  });

  it('uses bottom-left coordinates and flags negative clearance and tangency', () => {
    expect(calculateClearances({ ...plate, centerX: 113, centerY: 24 })).toEqual({
      left: 93,
      right: -13,
      bottom: 4,
      top: 36,
      minimum: -13,
      status: 'intersects',
    });
    expect(calculateClearances({ ...plate, centerY: 20 })).toMatchObject({
      bottom: 0,
      minimum: 0,
      status: 'touching',
    });
  });

  it('distinguishes a missed corner, exterior contact, and a hole covering the whole plate', () => {
    expect(calculateClearances({ ...plate, diameter: 4, centerX: -2, centerY: -2 })?.status).toBe(
      'outside',
    );
    expect(calculateClearances({ ...plate, centerX: -20 })?.status).toBe('exteriorContact');
    expect(calculateClearances({ ...plate, diameter: 160 })?.status).toBe('coversPlate');
  });

  it('rejects nonfinite or nonpositive geometry', () => {
    for (const geometry of [
      { ...plate, diameter: 0 },
      { ...plate, diameter: -1 },
      { ...plate, width: 0 },
      { ...plate, height: -1 },
      { ...plate, centerX: Number.NaN },
      { ...plate, centerY: Number.POSITIVE_INFINITY },
    ])
      expect(calculateClearances(geometry)).toBeNull();
  });

  it('updates the readout and restores defaults from the public controls', async () => {
    await TestBed.configureTestingModule({ imports: [ClearanceDemo] }).compileComponents();
    const fixture = TestBed.createComponent(ClearanceDemo);
    await fixture.whenStable();
    const panel: HTMLElement = fixture.nativeElement;
    const diameter = panel.querySelector<HTMLInputElement>('input[type="number"]')!;
    const status = panel.querySelector('#clearance-status')!;
    const minimum = panel.querySelector('.summary dd')!;
    expect(diameter.value).toBe('40');
    expect(minimum.textContent).toContain('20.00');

    diameter.value = '90';
    diameter.dispatchEvent(new Event('input', { bubbles: true }));
    await fixture.whenStable();
    expect(minimum.textContent).toContain('-5.00');
    expect(status.textContent).toContain('crosses');

    panel.querySelector<HTMLButtonElement>('button')!.click();
    await fixture.whenStable();
    expect(diameter.value).toBe('40');
    expect(status.textContent).toContain('fully contained');
  });
});
