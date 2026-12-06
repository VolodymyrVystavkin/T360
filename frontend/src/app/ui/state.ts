import { Component, input } from '@angular/core';
import { UiIcon } from './icon';
@Component({
  selector: 'ui-state',
  imports: [UiIcon],
  template: `<div
    class="state"
    [class.compact]="compact()"
    [class.loading]="kind() === 'loading'"
    [class.error]="kind() === 'error'"
  >
    <span class="state-icon" aria-hidden="true"><ui-icon [name]="icon() || (kind() === 'empty' ? 'select' : 'info')" /></span>
    <div class="state-content">
      <div [attr.role]="kind() === 'error' ? 'alert' : 'status'">
        <h3>{{ title() }}</h3>
        @if (text()) { <p>{{ text() }}</p> }
      </div>
      <ng-content />
    </div>
  </div>`,
  styles: `
    :host {
      display: block;
    }
    .state {
      display: flex;
      align-items: start;
      gap: var(--space-3);
      padding: var(--space-4);
      color: var(--text-secondary);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      background: var(--surface-muted);
    }
    .state-content { min-inline-size: 0; }
    h3 {
      margin: 0 0 var(--space-1);
      color: var(--text);
      font-size: 14px;
    }
    p {
      margin: 0;
      font-size: 13px;
      line-height: 1.5;
    }
    .state-icon {
      display: grid;
      place-items: center;
      inline-size: 32px;
      block-size: 32px;
      flex-shrink: 0;
      border-radius: var(--radius-sm);
      background: var(--brand-subtle);
      color: var(--brand-hover);
    }
    .state-icon ui-icon { inline-size: var(--control-icon); block-size: var(--control-icon); }
    .compact {
      flex-direction: column;
      align-items: center;
      text-align: center;
      padding: var(--space-3);
    }
    .error {
      border-style: solid;
      border-color: var(--error);
      background: var(--error-bg);
    }
    .error h3,
    .error p {
      color: var(--error-text);
    }
    .loading .state-icon {
      border: 3px solid var(--brand-subtle);
      border-top-color: var(--brand);
      border-radius: 50%;
      animation: spin 1s linear infinite;
    }
    .loading ui-icon {
      visibility: hidden;
    }
    @keyframes spin {
      to {
        transform: rotate(360deg);
      }
    }
  `,
})
export class UiState {
  compact = input(false);
  kind = input<'empty' | 'loading' | 'error'>('empty');
  title = input('');
  text = input('');
  icon = input('');
}
