import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { WorkbenchHeader } from './workbench-header';

describe('Workbench header navigation', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [WorkbenchHeader] }).compileComponents();
  });

  it('provides one CAD destination and a File shortcut to Sketch', async () => {
    const fixture = TestBed.createComponent(WorkbenchHeader);
    const changes: string[] = [];
    const openSketch = vi.fn();
    fixture.componentInstance.workspaceChange.subscribe((value) => changes.push(value));
    fixture.componentInstance.openSketch.subscribe(openSketch);
    await fixture.whenStable();
    const element: HTMLElement = fixture.nativeElement;
    element.querySelector<HTMLElement>('.app-menu summary')!.click();
    await fixture.whenStable();
    expect(element.querySelector('details')!.open).toBe(true);
    const item = element.querySelector<HTMLButtonElement>('.dropdown button')!;
    item.click();
    await fixture.whenStable();
    expect(openSketch).toHaveBeenCalledOnce();
    expect(changes).toEqual([]);
    const workspace = element.querySelectorAll<HTMLDetailsElement>('.app-menu details')[1];
    workspace.querySelector('summary')!.click();
    const cad = workspace.querySelector<HTMLButtonElement>('.dropdown button')!;
    expect(cad.textContent?.trim()).toBe('CAD Workspace');
    cad.click();
    expect(changes).toEqual(['cad']);
  });

  it('supports keyboard tab switching and exposes workflow help', async () => {
    const fixture = TestBed.createComponent(WorkbenchHeader);
    fixture.componentRef.setInput('analysisTab', 'cad');
    fixture.componentInstance.analysisTabChange.subscribe((tab) =>
      fixture.componentRef.setInput('analysisTab', tab),
    );
    await fixture.whenStable();
    const element: HTMLElement = fixture.nativeElement;
    element
      .querySelector('#cad-tab')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await fixture.whenStable();
    expect(element.querySelector('#manual-tab')!.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement?.id).toBe('manual-tab');
    (element.querySelector('[aria-controls=workbench-help]') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(element.querySelector('#workbench-help')?.textContent).toContain('Analyze Tolerances');
    (element.querySelector('.close-help') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(element.querySelector('#workbench-help')).toBeNull();
  });

  it('keeps the project identity and status in the CAD header and omits the CAD launch shortcut', async () => {
    const fixture = TestBed.createComponent(WorkbenchHeader);
    fixture.componentRef.setInput('workspace', 'cad');
    fixture.componentRef.setInput('context', 'Motor mount');
    fixture.componentRef.setInput('saveStatus', 'Unsaved changes');
    await fixture.whenStable();
    const header: HTMLElement = fixture.nativeElement;
    expect(header.querySelector('.project-name')?.textContent).toBe('Motor mount');
    expect(header.querySelector('[aria-label="Project save status"]')?.textContent).toBe('Unsaved changes');
    expect(header.querySelector('.open-editor')).toBeNull();
    expect(header.querySelector('.document-bar')).toBeNull();
  });
});
