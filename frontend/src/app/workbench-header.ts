import { UiIcon } from './ui/icon';
import { Component, ElementRef, HostListener, inject, input, output, signal } from '@angular/core';
import { signOutScope, type Account } from './accounts/session';
import { InlineLoader } from './loading/inline-loader';
import { LoadingService } from './loading/loading.service';
import { BrandLogo } from './ui/brand-logo';

@Component({
  selector: 'workbench-header',
  imports: [BrandLogo, InlineLoader, UiIcon],
  templateUrl: './workbench-header.html',
  styleUrl: './workbench-header.scss',
})
export class WorkbenchHeader {
  private element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly loading = inject(LoadingService);
  closeMenus() {
    this.element.nativeElement.querySelectorAll('details').forEach((menu) => (menu.open = false));
  }
  goWorkspace(value: string) {
    this.closeMenus();
    this.workspaceChange.emit(value);
  }
  goSketch() {
    this.closeMenus();
    this.openSketch.emit();
  }
  @HostListener('document:click', ['$event']) outsideClick(event: MouseEvent) {
    if (!this.element.nativeElement.contains(event.target as Node)) this.closeMenus();
  }
  @HostListener('keydown.escape') closeMenu() {
    const menu = this.element.nativeElement.querySelector('details[open]');
    this.closeMenus();
    menu?.querySelector('summary')?.focus();
  }
  workspace = input('tolerance');
  account = input<Account | null>(null);
  readonly signingOut = this.loading.pending(signOutScope);
  readonly signOutOperation = this.loading.visible(signOutScope);
  signOut = output<void>();
  analysisTab = input<'cad' | 'manual'>('manual');
  context = input('');
  saveStatus = input('Local workspace');
  workspaceChange = output<string>();
  openSketch = output<void>();
  analysisTabChange = output<'cad' | 'manual'>();
  helpOpen = signal(false);
  chooseTab(tab: 'cad' | 'manual', focus = false) {
    this.goWorkspace('tolerance');
    this.analysisTabChange.emit(tab);
    if (focus) document.getElementById(tab + '-tab')?.focus();
  }
}
