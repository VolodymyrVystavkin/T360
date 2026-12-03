import { DatePipe } from '@angular/common';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { FormsModule, NgForm } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Account, AccountSession, errorMessage } from './session';

@Component({
  selector: 'account-profile',
  imports: [DatePipe, FormsModule, RouterLink],
  templateUrl: './profile.html',
  styleUrl: './account.scss',
})
export class ProfilePage {
  readonly session = inject(AccountSession);
  readonly initials = computed(() => {
    const user = this.session.account();
    return user ? `${user.first_name[0] ?? ''}${user.last_name[0] ?? ''}`.toUpperCase() : '';
  });
  readonly busy = signal(false);
  readonly avatarUnavailable = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  firstName = '';
  lastName = '';
  avatar = '';

  constructor() {
    effect(() => {
      const account = this.session.account();
      this.firstName = account?.first_name ?? '';
      this.lastName = account?.last_name ?? '';
      this.avatar = account?.avatar_url ?? '';
      this.avatarUnavailable.set(false);
    });
  }

  async save(form: NgForm) {
    if (this.busy() || form.invalid) return;
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    const id = this.session.account()?.id;
    try {
      const account = await this.session.request<Account>(
        'PATCH',
        '/api/users/me',
        {
          first_name: this.firstName.trim(),
          last_name: this.lastName.trim(),
          avatar_url: this.avatar.trim() || null,
        },
        true,
      );
      if (this.session.account()?.id === id) this.session.setAccount(account);
      this.notice.set('Profile saved.');
    } catch (error) {
      this.error.set(errorMessage(error, 'Could not update your profile.'));
    } finally {
      this.busy.set(false);
    }
  }
}
