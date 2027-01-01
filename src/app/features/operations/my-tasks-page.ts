import { Component } from '@angular/core';
import { OpsTasksCard } from '../profile/ops-tasks-card';

/**
 * My Tasks: an Operations person's (or Trainer's) own to-do page. Day by day, the stores they are sent to and the
 * tasks their schedule maker wrote; they report on each one (in progress, done, not done) and say what happened,
 * and their schedule maker sees it on the Operations board.
 */
@Component({
  selector: 'app-my-tasks-page',
  imports: [OpsTasksCard],
  template: `<div class="my-tasks-page"><app-ops-tasks-card [show]="true" /></div>`,
  styles: `.my-tasks-page { max-width: 760px; }`,
})
export class MyTasksPage {}
