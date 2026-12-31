import { Component, signal } from '@angular/core';
import { LatenessCard } from '../profile/lateness-card';

type Tab = 'late' | 'base' | 'commission';

/**
 * My Pay: each person's own side of payroll, in the same three parts as the Payroll page admins and managers use:
 * their late days and what they cost, their base pay and their commission. For now only "Late" has something to
 * show; base pay and commission come next.
 */
@Component({
  selector: 'app-my-pay-page',
  imports: [LatenessCard],
  template: `
    <div class="hr-tabs" role="tablist">
      @for (t of tabs; track t.id) {
        <button type="button" role="tab" class="hr-tab" [class.active]="tab() === t.id" [attr.aria-selected]="tab() === t.id" (click)="tab.set(t.id)">
          <i class="bi" [class]="t.icon"></i><span>{{ t.label }}</span>
        </button>
      }
    </div>
    @if (tab() === 'late') {
      <div class="my-pay"><app-lateness-card /></div>
    } @else {
      <div class="card tc-card">
        <div class="empty-state">
          <i class="bi" [class]="tab() === 'base' ? 'bi-cash-stack' : 'bi-graph-up-arrow'"></i>
          {{ tab() === 'base' ? 'Base pay' : 'Commission' }} · coming soon
        </div>
      </div>
    }
  `,
  styles: `.my-pay { max-width: 720px; }`,
})
export class MyPayPage {
  protected readonly tabs: { id: Tab; label: string; icon: string }[] = [
    { id: 'late', label: 'Late', icon: 'bi-alarm' },
    { id: 'base', label: 'Base pay', icon: 'bi-cash-stack' },
    { id: 'commission', label: 'Commission', icon: 'bi-graph-up-arrow' },
  ];
  protected readonly tab = signal<Tab>('late');
}
