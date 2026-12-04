import { DOCUMENT } from '@angular/common';
import {
  Component,
  ElementRef,
  HostListener,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { hasVerifiedAccess } from '../accounts/guards';
import { AccountSession, errorMessage, signOutScope } from '../accounts/session';
import { InlineLoader } from '../loading/inline-loader';
import { LoadingService } from '../loading/loading.service';
import { BrandLogo } from '../ui/brand-logo';
import { UiIcon } from '../ui/icon';

type MenuName = 'product' | 'solutions' | 'resources' | 'account';

interface SectionLink {
  label: string;
  fragment: string;
}

interface LinkGroup {
  title?: string;
  links: SectionLink[];
}

interface NavigationMenu {
  id: Exclude<MenuName, 'account'>;
  label: string;
  groups: LinkGroup[];
}

@Component({
  selector: 't360-landing-header',
  imports: [BrandLogo, InlineLoader, RouterLink, UiIcon],
  templateUrl: './landing-header.html',
  styleUrl: './landing-header.scss',
})
export class LandingHeader {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly session = inject(AccountSession);
  private readonly loading = inject(LoadingService);

  readonly githubUrl = input<string | null>(null);
  readonly account = computed(() =>
    hasVerifiedAccess(this.session) ? this.session.account() : null,
  );
  readonly openMenu = signal<MenuName | null>(null);
  readonly mobileOpen = signal(false);
  readonly signingOut = this.loading.pending(signOutScope);
  readonly signOutOperation = this.loading.visible(signOutScope);
  readonly signOutError = signal('');

  readonly menus: NavigationMenu[] = [
    {
      id: 'product',
      label: 'Product',
      groups: [
        {
          title: 'Design and modeling',
          links: [
            { label: 'Sketches and constraints', fragment: 'sketching' },
            { label: '3D modeling', fragment: 'modeling' },
            { label: 'Engineering drawings', fragment: 'drawings' },
            { label: 'Import and export', fragment: 'formats' },
          ],
        },
        {
          title: 'Engineering and analysis',
          links: [
            { label: 'Tolerance analysis', fragment: 'analysis' },
            { label: 'GD&T', fragment: 'gdt' },
            { label: 'Monte Carlo simulation', fragment: 'monte-carlo' },
            { label: 'Engineering measurements', fragment: 'clearance' },
            { label: 'Reports', fragment: 'analysis-reports' },
          ],
        },
      ],
    },
    {
      id: 'solutions',
      label: 'Solutions',
      groups: [
        {
          links: [
            { label: 'Mechanical engineering', fragment: 'mechanical' },
            { label: 'Manufacturing engineering', fragment: 'manufacturing' },
            { label: 'Product design', fragment: 'product-design' },
            { label: 'Quality engineering', fragment: 'quality' },
            { label: 'Engineering education', fragment: 'education' },
          ],
        },
      ],
    },
    {
      id: 'resources',
      label: 'Resources',
      groups: [
        {
          links: [
            { label: 'Documentation', fragment: 'documentation' },
            { label: 'Getting started', fragment: 'getting-started' },
            { label: 'Tutorials', fragment: 'tutorials' },
            { label: 'Engineering guides', fragment: 'engineering-guides' },
            { label: 'Release notes', fragment: 'release-notes' },
          ],
        },
      ],
    },
  ];

  toggleMobile() {
    if (this.mobileOpen()) this.closeNavigation();
    else this.mobileOpen.set(true);
  }

  toggleMenu(menu: MenuName) {
    this.openMenu.set(this.openMenu() === menu ? null : menu);
  }

  closeNavigation() {
    this.openMenu.set(null);
    this.mobileOpen.set(false);
  }

  goToSection(fragment: string) {
    this.closeNavigation();
    const section = this.document.getElementById(fragment);
    if (section) {
      if (!section.hasAttribute('tabindex')) section.tabIndex = -1;
      section.focus({ preventScroll: true });
    }
  }

  leaveMenu(event: FocusEvent, menu: MenuName) {
    const container = event.currentTarget as HTMLElement;
    const target = event.relatedTarget as Node | null;
    if (this.openMenu() === menu && target && !container.contains(target)) this.openMenu.set(null);
  }

  openWithArrow(event: KeyboardEvent, menu: MenuName) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    this.openMenu.set(menu);
    afterNextRender(
      () => {
        const items = this.menuItems(menu);
        items.at(event.key === 'ArrowDown' ? 0 : -1)?.focus();
      },
      { injector: this.injector },
    );
  }

  moveWithArrow(event: KeyboardEvent, menu: MenuName) {
    const items = this.menuItems(menu);
    const index = items.indexOf(this.document.activeElement as HTMLElement);
    let next: number;
    switch (event.key) {
      case 'ArrowDown':
        next = (index + 1) % items.length;
        break;
      case 'ArrowUp':
        next = (index + items.length - 1) % items.length;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = items.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    items[next]?.focus();
  }

  @HostListener('document:pointerdown', ['$event'])
  closeOnOutsidePress(event: PointerEvent) {
    if (!event.composedPath().includes(this.host.nativeElement)) this.closeNavigation();
  }

  @HostListener('focusout', ['$event'])
  closeOnFocusLeaving(event: FocusEvent) {
    const target = event.relatedTarget as Node | null;
    if (target && !this.host.nativeElement.contains(target)) this.closeNavigation();
  }

  @HostListener('keydown.escape', ['$event'])
  dismiss(event: Event) {
    const menu = this.openMenu();
    if (menu) {
      event.preventDefault();
      this.openMenu.set(null);
      this.document.getElementById('landing-trigger-' + menu)?.focus();
    } else if (this.mobileOpen()) {
      event.preventDefault();
      this.closeNavigation();
      this.document.getElementById('landing-mobile-trigger')?.focus();
    }
  }

  async signOut() {
    if (this.signingOut()) return;
    this.signOutError.set('');
    try {
      await this.session.signOut();
      this.openMenu.set(null);
      afterNextRender(
        () => {
          this.document.getElementById('landing-sign-in')?.focus();
        },
        { injector: this.injector },
      );
    } catch (error) {
      this.signOutError.set(errorMessage(error, 'Could not sign out. Please try again.'));
    }
  }

  private menuItems(menu: MenuName): HTMLElement[] {
    const panel = this.document.getElementById('landing-menu-' + menu);
    return Array.from(panel?.querySelectorAll<HTMLElement>('a[href], button:not(:disabled)') ?? []);
  }
}
