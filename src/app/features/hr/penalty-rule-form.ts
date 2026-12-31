import { Component, effect, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { money } from '../../core/late-penalty';
import { PenaltyRule } from '../../core/models';
import { ToastService } from '../../core/toast.service';

/**
 * The late penalty, set by an admin in Payroll, kept as simple as it gets: on or off, and how much each minute late
 * costs ("$1 per minute"). Once saved it only shows what is in force; "Edit" opens the two fields again. Nothing else: every minute after the store opens counts, with no free minutes, no daily
 * limit and nobody left out.
 */
@Component({
  selector: 'app-penalty-rule-form',
  imports: [FormsModule],
  template: `
    @if (!editing()) {
      <!-- Saved: just what is in force, and a way to change it. -->
      <div class="tc-rule hr-rule">
        <span class="hr-rule-icon" [class.is-on]="rule().enabled"><i class="bi bi-alarm"></i></span>
        <div class="flex-grow-1">
          <div class="d-flex align-items-center gap-2">
            <span class="fw-semibold">Late penalty</span>
            <span class="tc-pill" [class.is-green]="rule().enabled" [class.is-gray]="!rule().enabled">{{ rule().enabled ? 'On' : 'Off' }}</span>
          </div>
          @if (rule().enabled) {
            <div class="hr-rule-amount">{{ money(rule().ratePerMinute) }} <span class="tc-muted fw-normal">per minute late</span></div>
          }
        </div>
        <button type="button" class="btn btn-outline-dark rounded-pill px-3" (click)="edit()">
          <i class="bi bi-pencil me-1"></i>{{ rule().enabled ? 'Edit' : 'Set up' }}
        </button>
      </div>
    } @else {
      <div class="tc-rule hr-rule is-editing">
        <div class="form-check form-switch mb-0">
          <input class="form-check-input" type="checkbox" role="switch" id="prOn" [(ngModel)]="enabled" />
          <label class="form-check-label fw-semibold" for="prOn">Late penalty</label>
        </div>
        <div class="input-group hr-rule-rate">
          <span class="input-group-text">$</span>
          <input id="prRate" type="number" class="form-control" min="0" max="1000" step="0.25" [(ngModel)]="rate" [disabled]="!enabled"
                 placeholder="1.00" aria-label="Amount per minute late" />
          <span class="input-group-text">per minute late</span>
        </div>
        <div class="d-flex gap-2 ms-auto">
          <button type="button" class="btn btn-light rounded-pill px-3" [disabled]="saving()" (click)="cancel()">Cancel</button>
          <button type="button" class="btn btn-primary rounded-pill px-4" [disabled]="saving()" (click)="save()">
            @if (saving()) { <span class="spinner-border spinner-border-sm me-1"></span> }
            Save
          </button>
        </div>
      </div>
    }
  `,
})
export class PenaltyRuleForm {
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);

  /** The rule in force: the form starts from it (and again whenever it changes). */
  readonly rule = input.required<PenaltyRule>();
  /** The rule as saved. */
  readonly saved = output<PenaltyRule>();

  protected enabled = false;
  protected rate: number | null = null;
  protected readonly saving = signal(false);
  /** Showing the fields (after "Edit"); otherwise just what is in force. */
  protected readonly editing = signal(false);
  protected readonly money = money;

  constructor() {
    effect(() => this.reset(this.rule()));
  }

  private reset(r: PenaltyRule): void {
    this.enabled = r.enabled;
    this.rate = r.ratePerMinute > 0 ? r.ratePerMinute : null;
  }

  protected edit(): void {
    this.reset(this.rule());
    // Setting it up for the first time: switched on, ready for the amount.
    if (!this.rule().enabled) this.enabled = true;
    this.editing.set(true);
  }

  protected cancel(): void {
    this.reset(this.rule());
    this.editing.set(false);
  }

  protected save(): void {
    if (this.saving()) return;
    const rate = Number(this.rate) || 0;
    if (this.enabled && rate <= 0) {
      this.toast.error('Enter the amount per minute.');
      return;
    }
    this.saving.set(true);
    this.api
      .savePenaltyRule({
        enabled: this.enabled,
        ratePerMinute: rate,
        // Switched on, every minute late counts: no free minutes, no daily limit, nobody left out. Switched off,
        // the free minutes before someone shows as late stay as they were.
        graceMinutes: this.enabled ? 0 : this.rule().graceMinutes,
        maxPerDay: null,
        managersExempt: false,
        traineesExempt: false,
      })
      .subscribe({
        next: (rule) => {
          this.saving.set(false);
          this.editing.set(false);
          this.toast.success(rule.enabled ? 'Late penalty on.' : 'Late penalty off.');
          this.saved.emit(rule);
        },
        error: () => this.saving.set(false),
      });
  }
}
