import { Component, ElementRef, afterRenderEffect, input, output, viewChild } from '@angular/core';
import { UiIcon } from './icon';

@Component({
  selector: 'workspace-nav',
  imports: [UiIcon],
  template: `<nav #navigation aria-label="Main navigation">
    @for (item of items; track item.id) {
      <button
        type="button"
        [attr.aria-current]="workspace() === item.id ? 'page' : null"
        (click)="navigate.emit(item.id)"
      >
        <ui-icon [name]="item.icon" /><span>{{ item.label }}</span>
      </button>
    }
  </nav>`,
  styles: `
    :host {
      display: block;
      background: var(--surface);
      border-inline-end: 1px solid var(--border);
    }
    nav {
      position: sticky;
      inset-block-start: 0;
      display: flex;
      flex-direction: column;
      gap: var(--space-1);
      padding: var(--space-2) var(--space-1);
    }
    button {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: var(--space-1);
      min-block-size: 56px;
      padding: var(--space-1);
      border: 1px solid transparent;
      border-radius: var(--radius-sm);
      background: none;
      color: var(--text-secondary);
      font: 500 11px/1.2 var(--font);
    }
    button:hover {
      background: var(--surface-muted);
      color: var(--text);
    }
    button[aria-current='page'] {
      background: var(--brand-subtle);
      border-color: var(--border);
      color: var(--brand-hover);
      font-weight: 650;
    }
    button:focus-visible {
      outline-offset: -2px;
    }
    ui-icon {
      inline-size: 20px;
      block-size: 20px;
    }
    @media (max-width: 1100px) {
      :host {
        border-inline-end: 0;
        border-block-end: 1px solid var(--border);
      }
      nav {
        position: static;
        flex-direction: row;
        padding: var(--space-1) var(--space-2);
        overflow-x: auto;
        scrollbar-width: thin;
      }
      button {
        flex: 1 0 max-content;
        min-block-size: var(--touch-target);
        flex-direction: row;
        padding-inline: var(--space-2);
        white-space: nowrap;
      }
      ui-icon {
        inline-size: var(--control-icon);
        block-size: var(--control-icon);
      }
    }
  `,
})
export class WorkspaceNav {
  workspace = input('tolerance');
  navigate = output<string>();
  private readonly navigation = viewChild.required<ElementRef<HTMLElement>>('navigation');

  constructor() {
    afterRenderEffect(() => {
      this.workspace();
      const navigation = this.navigation().nativeElement;
      if (navigation.scrollWidth > navigation.clientWidth) {
        navigation.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    });
  }

  protected readonly items = [
    { id: 'dashboard', label: 'Dashboard', icon: 'dashboard' },
    { id: 'projects', label: 'Projects', icon: 'folder' },
    { id: 'cad', label: 'CAD Workspace', icon: 'cad' },
    { id: 'dimensions', label: 'Dimensions & GD&T', icon: 'dimension' },
    { id: 'tolerance', label: 'Tolerance Analysis', icon: 'analysis' },
    { id: 'reports', label: 'Reports', icon: 'export' },
    { id: 'settings', label: 'Settings', icon: 'settings' },
  ];
}
