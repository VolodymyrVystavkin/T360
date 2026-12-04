import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CadRibbon, CadRibbonControls, CadRibbonTab } from './cad-ribbon';

@Component({
  imports: [CadRibbon, CadRibbonControls],
  template: `
    <t360-cad-ribbon [tabs]="tabs">
      <ng-template cadRibbonControls="view" cadRibbonGroup="Display">
        <button type="button" data-display>Show Grid</button>
      </ng-template>
    </t360-cad-ribbon>
  `,
})
class RibbonHost {
  readonly execute = vi.fn();
  readonly tabs: CadRibbonTab[] = [
    {
      id: 'model',
      label: 'Model',
      commands: [
        {
          id: 'extrude',
          label: 'Extrude',
          icon: 'cube',
          group: 'Create',
          tooltip: 'Extrude a profile',
          action: this.execute,
          active: true,
        },
        {
          id: 'revolve',
          label: 'Revolve',
          icon: 'arc',
          group: 'Create',
          tooltip: 'Revolve a profile',
          action: this.execute,
          enabled: false,
        },
        {
          id: 'sweep',
          label: 'Sweep',
          icon: 'polyline',
          group: 'Create',
          tooltip: 'Sweep a profile',
          action: this.execute,
          planned: true,
        },
        {
          id: 'loft',
          label: 'Loft',
          icon: 'layers',
          group: 'Create',
          tooltip: 'Loft between profiles',
          visible: false,
        },
      ],
    },
    { id: 'inspect', label: 'Inspect', commands: [] },
    { id: 'view', label: 'View', commands: [] },
    { id: 'tools', label: 'Tools', commands: [] },
  ];
}

describe('CAD ribbon', () => {
  it('runs the enabled command and marks disabled and planned commands without running either', () => {
    const fixture = TestBed.createComponent(RibbonHost);
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    const command = (id: string) =>
      element.querySelector<HTMLButtonElement>(`[data-command="${id}"]`)!;
    expect(command('extrude').getAttribute('aria-pressed')).toBe('true');
    expect(command('revolve').disabled).toBe(true);
    expect(command('sweep').disabled).toBe(true);
    expect(command('sweep').textContent).toContain('Planned');
    expect(command('loft')).toBeNull();
    command('extrude').click();
    command('revolve').click();
    command('sweep').click();
    expect(fixture.componentInstance.execute).toHaveBeenCalledOnce();
  });

  it('uses roving focus, loops tabs, and presents projected controls in their own group', () => {
    const fixture = TestBed.createComponent(RibbonHost);
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    const [model, inspect, view, tools] =
      element.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    const panel = (button: HTMLButtonElement) =>
      element.querySelector<HTMLElement>(`#${button.getAttribute('aria-controls')}`)!;
    const press = (button: HTMLButtonElement, key: string) => {
      button.dispatchEvent(new KeyboardEvent('keydown', { key }));
      fixture.detectChanges();
    };
    model.focus();
    expect(model.tabIndex).toBe(0);
    expect(panel(view).hidden).toBe(true);
    press(model, 'ArrowLeft');
    expect(document.activeElement).toBe(tools);
    press(tools, 'Home');
    expect(document.activeElement).toBe(model);
    press(model, 'ArrowRight');
    expect(document.activeElement).toBe(inspect);
    press(inspect, 'ArrowRight');
    expect(document.activeElement).toBe(view);
    expect(view.getAttribute('aria-selected')).toBe('true');
    expect(model.tabIndex).toBe(-1);
    expect(panel(view).hidden).toBe(false);
    expect(panel(view).querySelector('[data-display]')).not.toBeNull();
    expect(panel(view).querySelector('[role="group"] p')?.textContent).toBe('Display');
    press(view, 'End');
    expect(document.activeElement).toBe(tools);
  });
});
