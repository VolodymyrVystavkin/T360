import { NgTemplateOutlet } from '@angular/common';
import {
  Component,
  Directive,
  ElementRef,
  TemplateRef,
  computed,
  contentChildren,
  inject,
  input,
  model,
} from '@angular/core';
import { UiIcon } from './icon';

export interface CadRibbonCommand {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  readonly group: string;
  readonly tooltip: string;
  readonly shortcut?: string;
  readonly visible?: boolean;
  readonly planned?: boolean;
  readonly enabled?: boolean;
  readonly active?: boolean;
  readonly emphasis?: 'primary' | 'secondary';
  readonly action?: () => void;
}

export interface CadRibbonTab {
  readonly id: string;
  readonly label: string;
  readonly commands: readonly CadRibbonCommand[];
}

@Directive({ selector: 'ng-template[cadRibbonControls]' })
export class CadRibbonControls {
  readonly tab = input.required<string>({ alias: 'cadRibbonControls' });
  readonly group = input.required<string>({ alias: 'cadRibbonGroup' });
  readonly template = inject(TemplateRef<unknown>);
}

interface RibbonGroup {
  readonly label: string;
  readonly commands: CadRibbonCommand[];
  readonly controls: CadRibbonControls[];
}

let nextRibbonId = 0;

@Component({
  selector: 't360-cad-ribbon',
  imports: [NgTemplateOutlet, UiIcon],
  templateUrl: './cad-ribbon.html',
  styleUrl: './cad-ribbon.scss',
})
export class CadRibbon {
  readonly tabs = input.required<readonly CadRibbonTab[]>();
  readonly activeTab = model('model');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly controls = contentChildren(CadRibbonControls);
  protected readonly id = `cad-ribbon-${++nextRibbonId}`;
  protected readonly selected = computed(() => {
    const tabs = this.tabs();
    return tabs.some((tab) => tab.id === this.activeTab()) ? this.activeTab() : tabs[0]?.id;
  });
  protected readonly panels = computed(() =>
    this.tabs().map((tab) => {
      const groups = new Map<string, RibbonGroup>();
      const groupFor = (label: string) => {
        let group = groups.get(label);
        if (!group) {
          group = { label, commands: [], controls: [] };
          groups.set(label, group);
        }
        return group;
      };

      for (const command of tab.commands) {
        if (command.visible !== false) groupFor(command.group).commands.push(command);
      }
      for (const control of this.controls()) {
        if (control.tab() === tab.id) groupFor(control.group()).controls.push(control);
      }
      return { id: tab.id, groups: [...groups.values()] };
    }),
  );

  focusActiveTab() {
    this.host.nativeElement
      .querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')
      ?.focus();
  }

  protected moveTab(event: KeyboardEvent, index: number) {
    const tabs = this.tabs();
    let destination: number;
    switch (event.key) {
      case 'ArrowRight':
        destination = (index + 1) % tabs.length;
        break;
      case 'ArrowLeft':
        destination = (index + tabs.length - 1) % tabs.length;
        break;
      case 'Home':
        destination = 0;
        break;
      case 'End':
        destination = tabs.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    this.activeTab.set(tabs[destination].id);
    const tablist = (event.currentTarget as HTMLElement).parentElement;
    tablist?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[destination]?.focus();
  }

  protected enabled(command: CadRibbonCommand): boolean {
    return !!command.action && command.enabled !== false && !command.planned;
  }

  protected execute(command: CadRibbonCommand) {
    if (this.enabled(command)) command.action?.();
  }

  protected description(command: CadRibbonCommand): string {
    if (command.planned) return `${command.tooltip} · Planned`;
    return command.shortcut ? `${command.tooltip} (${command.shortcut})` : command.tooltip;
  }
}
