import { DatePipe } from '@angular/common';
import { Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule, NgForm } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { InlineLoader } from '../loading/inline-loader';
import { LoadingService } from '../loading/loading.service';
import {
  Account,
  AccountSession,
  BrowserSession,
  Provider,
  errorMessage,
  providerName,
  signOutScope,
} from './session';

const settingsScope = 'account-settings';
const devicesScope = 'account-sessions';

@Component({
  selector: 'account-settings',
  imports: [DatePipe, FormsModule, InlineLoader, RouterLink],
  templateUrl: './account-settings.html',
  styleUrl: './account.scss',
})
export class AccountSettingsPage implements OnInit {
  readonly session = inject(AccountSession);
  private readonly loading = inject(LoadingService);
  readonly status = input('');
  readonly signedOut = output<void>();
  readonly providerName = providerName;
  readonly devices = signal<BrowserSession[] | null>(null);
  private readonly updatingSettings = this.loading.pending(settingsScope);
  private readonly signingOut = this.loading.pending(signOutScope);
  private readonly settingsOperation = this.loading.visible(settingsScope);
  private readonly signOutOperation = this.loading.visible(signOutScope);
  readonly busy = computed(() => this.updatingSettings() || this.signingOut());
  readonly operation = computed(() => this.settingsOperation() ?? this.signOutOperation());
  readonly devicesOperation = this.loading.visible(devicesScope);
  readonly loadingDevices = this.loading.pending(devicesScope);
  readonly error = signal('');
  readonly notice = signal('');
  readonly reveal = signal(false);
  readonly showDeletion = signal(false);
  currentPassword = '';
  password = '';
  confirmation = '';
  deletePassword = '';
  deleteConfirmation = '';

  ngOnInit() {
    if (this.status() === 'linked') this.notice.set('Sign-in provider linked.');
    if (this.status() === 'provider-error')
      this.error.set(
        'Provider linking could not be completed. Check the provider account and try again.',
      );
    void this.refreshDevices().catch((error) =>
      this.error.set(errorMessage(error, 'Could not load active sessions.')),
    );
  }

  private async refreshDevices() {
    this.devices.set(
      await this.loading.run(
        { scope: devicesScope, type: 'load-sessions', message: 'Loading sessions…', variant: 'inline' },
        () => this.session.request<BrowserSession[]>('GET', '/api/users/me/sessions', undefined, true),
      ),
    );
  }

  private async perform(command: () => Promise<void>) {
    if (this.busy()) return;
    this.error.set('');
    this.notice.set('');
    try {
      await command();
    } catch (error) {
      this.error.set(errorMessage(error, 'Could not update your account. Please try again.'));
    }
  }

  private update(type: string, message: string, command: () => Promise<void>) {
    return this.perform(() => this.loading.run(
      { scope: settingsScope, type, message, variant: 'inline' },
      command,
    ));
  }

  passwordChange(form: NgForm) {
    if (form.invalid) return;
    if (this.password !== this.confirmation) {
      this.error.set('Enter the same new password in both fields.');
      return;
    }
    return this.update('password', 'Saving password…', async () => {
      const id = this.session.account()?.id;
      try {
        const account = await this.session.request<Account>(
          'POST',
          '/api/users/me/change-password',
          {
            current_password: this.currentPassword || null,
            password: this.password,
            confirm_password: this.confirmation,
          },
          true,
        );
        if (this.session.account()?.id !== id) return;
        this.session.setAccount(account);
        this.notice.set('Password saved. Other sessions have been signed out.');
        await this.refreshDevices();
      } finally {
        this.currentPassword = this.password = this.confirmation = '';
      }
    });
  }

  link(provider: Provider) {
    return this.update(provider, `Opening ${providerName[provider]}…`, () => this.session.external(provider, 'link'));
  }

  signOut(all = false) {
    return this.perform(async () => {
      await this.session.signOut(all);
      this.signedOut.emit();
    });
  }

  revoke(device: BrowserSession) {
    return this.update(device.id, device.current ? 'Signing out…' : 'Revoking session…', async () => {
      await this.session.request('DELETE', `/api/users/me/sessions/${device.id}`, undefined, true);
      if (device.current) {
        this.session.setAccount(null);
        this.signedOut.emit();
      } else {
        this.notice.set('Session signed out.');
        await this.refreshDevices();
      }
    });
  }

  deleteAccount(form: NgForm) {
    if (form.invalid || this.deleteConfirmation !== 'DELETE') return;
    return this.update('delete', 'Deleting your account…', async () => {
      try {
        await this.session.request(
          'DELETE',
          '/api/users/me',
          {
            confirmation: this.deleteConfirmation,
            current_password: this.deletePassword || null,
          },
          true,
        );
        this.session.setAccount(null);
        this.signedOut.emit();
      } finally {
        this.deletePassword = '';
      }
    });
  }
}
