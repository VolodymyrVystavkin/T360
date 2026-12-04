import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { EngineeringLoader } from './engineering-loader';
import { GlobalLoader } from './global-loader';
import { LoadingOverlay } from './loading-overlay';
import { ProgressIndicator } from './progress-indicator';

describe('T360 loading components', () => {
  it('animates the shared T360 mark and switches to the requested engineering variant', () => {
    const fixture = TestBed.createComponent(EngineeringLoader);
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.getAttribute('aria-hidden')).toBe('true');
    expect(element.querySelector('.t360-brand-build t360-brand-logo .logo-mark')?.textContent).toBe(
      'T',
    );

    for (const variant of ['wireframe', 'sketch', 'modeling', 'analysis'] as const) {
      fixture.componentRef.setInput('variant', variant);
      fixture.detectChanges();
      expect(element.querySelector(`svg.${variant}`)).not.toBeNull();
      expect(element.querySelector('.t360-brand-build')).toBeNull();
    }

    fixture.componentRef.setInput('variant', 'inline');
    fixture.detectChanges();
    expect(element.querySelector('t360-inline-loader .ring')).not.toBeNull();
  });

  it('renders one original mark with the full wordmark in the application loader', () => {
    const fixture = TestBed.createComponent(GlobalLoader);
    fixture.componentRef.setInput('operation', { message: 'Starting T360', variant: 'assembly' });
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.querySelectorAll('t360-brand-logo .logo-mark')).toHaveLength(1);
    expect(element.querySelector('.brand-wordmark')?.textContent?.trim()).toBe('Tolerance 360');
    expect(element.querySelector('[role="status"]')?.textContent).toBe('Starting T360');
    expect(element.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBeNull();
  });

  it('only exposes a percentage when the operation reports a valid value', () => {
    const fixture = TestBed.createComponent(ProgressIndicator);
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    const bar = element.querySelector('[role="progressbar"]');
    expect(bar?.hasAttribute('aria-valuenow')).toBe(false);
    expect(element.textContent).not.toContain('%');

    fixture.componentRef.setInput('progress', 62.5);
    fixture.detectChanges();
    expect(bar?.getAttribute('aria-valuemin')).toBe('0');
    expect(bar?.getAttribute('aria-valuemax')).toBe('100');
    expect(bar?.getAttribute('aria-valuenow')).toBe('62');
    expect(element.textContent).toContain('62%');

    fixture.componentRef.setInput('progress', Number.NaN);
    fixture.detectChanges();
    expect(bar?.hasAttribute('aria-valuenow')).toBe(false);
    expect(element.textContent).not.toContain('%');
  });

  it('announces the active operation and exposes cancellation as a button', () => {
    const fixture = TestBed.createComponent(LoadingOverlay);
    const cancel = vi.fn();
    fixture.componentRef.setInput('operation', {
      message: 'Reading STEP solid',
      variant: 'wireframe',
      blocking: true,
      cancel,
    });
    fixture.componentRef.setInput('cancelLabel', 'Stop waiting');
    fixture.detectChanges();

    const element: HTMLElement = fixture.nativeElement;
    expect(element.querySelector('[role="status"]')?.textContent).toBe('Reading STEP solid');
    const button = element.querySelector('button');
    expect(button?.textContent?.trim()).toBe('Stop waiting');
    button?.click();
    expect(cancel).toHaveBeenCalledOnce();

    fixture.componentRef.setInput('operation', null);
    fixture.detectChanges();
    expect(element.querySelector('.overlay')).toBeNull();
    expect(element.querySelector('[role="status"]')?.textContent).toBe('');
  });
});
