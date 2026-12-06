import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { MatMenuHarness } from '@angular/material/menu/testing';
import { CadRibbon, CadRibbonCommand, CadRibbonTab } from './cad-ribbon';

@Component({
  imports: [CadRibbon],
  template: '<t360-cad-ribbon [tabs]="tabs" [actions]="actions" />',
})
class RibbonHost {
  readonly execute = vi.fn();
  readonly actions: CadRibbonCommand[] = [
    { id: 'save', label: 'Save Project', tooltip: 'Save the project', icon: 'save', action: this.execute },
  ];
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
          menu: 'More features',
        },
        {
          id: 'hole',
          label: 'Hole',
          icon: 'polyline',
          group: 'Create',
          tooltip: 'Cut a hole',
          action: this.execute,
          menu: 'More features',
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
  it('keeps secondary commands in a menu and runs only enabled commands', async () => {
    const fixture = TestBed.createComponent(RibbonHost);
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    const command = (id: string) =>
      element.querySelector<HTMLButtonElement>(`[data-command="${id}"]`)!;
    expect(command('extrude').getAttribute('aria-pressed')).toBe('true');
    expect(command('revolve')).toBeNull();
    command('extrude').click();
    expect(fixture.componentInstance.execute).toHaveBeenCalledOnce();

    const menu = await TestbedHarnessEnvironment.loader(fixture).getHarness(MatMenuHarness.with({ triggerText: 'More features' }));
    await menu.open();
    const [revolve, hole] = await menu.getItems();
    expect(await revolve.isDisabled()).toBe(true);
    expect(await hole.isDisabled()).toBe(false);
    await hole.click();
    expect(fixture.componentInstance.execute).toHaveBeenCalledTimes(2);
    expect(command('loft')).toBeNull();
  });

  it('uses roving focus, loops tabs and keeps the Save action available on other tabs', () => {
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
    const save = element.querySelector<HTMLButtonElement>('.ribbon-actions [data-command="save"]')!;
    expect(save.closest('[hidden]')).toBeNull();
    save.click();
    expect(fixture.componentInstance.execute).toHaveBeenCalledOnce();
    press(view, 'End');
    expect(document.activeElement).toBe(tools);
  });
});
