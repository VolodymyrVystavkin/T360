import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Account, AccountSession } from '../accounts/session';
import { LandingHeader } from './landing-header';

describe('LandingHeader', () => {
  const account = signal<Account | null>(null);

  beforeEach(() => {
    account.set(null);
    TestBed.configureTestingModule({
      imports: [LandingHeader],
      providers: [
        provideRouter([]),
        {
          provide: AccountSession,
          useValue: {
            account,
            unavailable: signal(false),
            sessionDenied: signal(false),
            verificationRequired: signal(false),
          },
        },
      ],
    });
  });

  it('opens disclosures using the keyboard and returns focus when dismissed', async () => {
    const fixture = TestBed.createComponent(LandingHeader);
    await fixture.whenStable();
    const element: HTMLElement = fixture.nativeElement;
    const button = element.querySelector<HTMLButtonElement>('#landing-trigger-product')!;
    const panel = element.querySelector<HTMLElement>('#landing-menu-product')!;
    const firstLink = panel.querySelector<HTMLAnchorElement>('a')!;
    button.focus();
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    await fixture.whenStable();

    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(panel.hidden).toBe(false);
    expect(firstLink.getAttribute('href')).toBe('#sketching');
    expect(document.activeElement).toBe(firstLink);
    firstLink.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await fixture.whenStable();

    expect(panel.hidden).toBe(true);
    expect(document.activeElement).toBe(button);
  });

  it('closes the mobile navigation when a visitor presses outside it', async () => {
    const fixture = TestBed.createComponent(LandingHeader);
    await fixture.whenStable();
    const toggle = fixture.nativeElement.querySelector(
      '#landing-mobile-trigger',
    ) as HTMLButtonElement;
    toggle.click();
    await fixture.whenStable();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');

    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await fixture.whenStable();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('offers actual guest routes and shows the protected workspace to a verified account', async () => {
    const fixture = TestBed.createComponent(LandingHeader);
    await fixture.whenStable();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.querySelector('.logo t360-brand-logo .logo-mark')?.textContent).toBe('T');
    expect(element.querySelector('#landing-sign-in')?.getAttribute('href')).toBe('/login');
    expect(element.querySelector('.primary-button')?.getAttribute('href')).toBe('/register');

    account.set({
      id: 'test-account',
      email: 'test@example.com',
      first_name: 'Avery',
      last_name: 'Engineer',
      avatar_url: null,
      has_password: true,
      providers: [],
      is_email_verified: true,
      created_at: '',
      updated_at: '',
      last_login_at: null,
    });
    await fixture.whenStable();

    expect(element.querySelector('.primary-button')?.getAttribute('href')).toBe('/dashboard');
    expect(element.querySelector('#landing-trigger-account')?.textContent).toContain('Avery');
  });
});
