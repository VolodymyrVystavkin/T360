import { TestBed } from '@angular/core/testing';
import { ViewportDisplay } from './viewport-display';
import { defaultViewportDisplay } from './viewport-display-settings';

describe('Viewport display controls', () => {
  function setup() {
    const fixture = TestBed.configureTestingModule({ imports: [ViewportDisplay] }).createComponent(
      ViewportDisplay,
    );
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    const details = host.querySelector('details')!;
    const grid = host.querySelector<HTMLDetailsElement>('.grid-settings')!;
    return { fixture, host, details, grid, state: fixture.componentInstance.settings };
  }

  it('keeps each viewport reference and adaptive spacing independently configurable', () => {
    const { details, grid, host, state } = setup();
    expect(state()).toEqual(defaultViewportDisplay);
    details.open = true;
    grid.open = true;
    const options = host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect([...options].map((option) => option.checked)).toEqual([true, true, true, true, true, true]);

    options[2].click();
    expect(state()).toEqual({ ...defaultViewportDisplay, showOrigin: false });
    options[0].click();
    options[1].click();
    options[3].click();
    options[5].click();
    expect(state()).toEqual({
      ...defaultViewportDisplay,
      showGrid: false,
      showAxes: false,
      showOrigin: false,
      showIndicator: false,
      adaptiveSpacing: false,
    });
  });

  it('keeps applied millimeter spacing until both draft values are positive and finite', () => {
    const { fixture, host, details, grid, state } = setup();
    details.open = true;
    grid.open = true;
    const [minor, major] = host.querySelectorAll<HTMLInputElement>('input[type="number"]');
    const form = host.querySelector('form')!;
    const apply = () => {
      form.dispatchEvent(new Event('submit', { cancelable: true }));
      fixture.detectChanges();
    };
    expect([minor.valueAsNumber, major.valueAsNumber]).toEqual([10, 50]);

    minor.value = '0';
    major.value = '1e999';
    apply();
    expect(minor.getAttribute('aria-invalid')).toBe('true');
    expect(major.getAttribute('aria-invalid')).toBe('true');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('greater than zero');
    expect(state()).toEqual(defaultViewportDisplay);

    minor.value = '2.5';
    major.value = '12.5';
    apply();
    expect(state()).toEqual({ ...defaultViewportDisplay, minorSpacing: 2.5, majorSpacing: 12.5 });
    expect(minor.hasAttribute('aria-invalid')).toBe(false);
    expect(major.hasAttribute('aria-invalid')).toBe(false);
  });

  it('defaults existing sketch bodies to opaque and retains the transparent and hidden settings', () => {
    const { fixture, host, state } = setup();
    const bodies = host.querySelector('select')!;
    expect(bodies.value).toBe('solid');
    for (const setting of ['muted', 'hidden', 'solid'] as const) {
      bodies.value = setting;
      bodies.dispatchEvent(new Event('change'));
      fixture.detectChanges();
      expect(state().sketchBodies).toBe(setting);
    }
  });

  it('dismisses the nested panels with Escape and restores their disclosure focus', () => {
    const { details, grid, host } = setup();
    const trigger = details.querySelector('summary')!;
    const gridTrigger = grid.querySelector('summary')!;
    const escape = () => new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
    details.open = true;
    grid.open = true;
    const input = host.querySelector<HTMLInputElement>('input[type="number"]')!;
    input.focus();
    input.dispatchEvent(escape());

    expect(grid.open).toBe(false);
    expect(details.open).toBe(true);
    expect(document.activeElement).toBe(gridTrigger);
    gridTrigger.dispatchEvent(escape());
    expect(details.open).toBe(false);
    expect(document.activeElement).toBe(trigger);

    details.open = true;
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(details.open).toBe(false);
  });
});
