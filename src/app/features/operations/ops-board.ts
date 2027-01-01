import { OpsBoard, OpsDay, OpsTask, OpsTaskStatus } from '../../core/models';

/** How many of a list of tasks stand where. */
export interface OpsCounts {
  total: number;
  todo: number;
  progress: number;
  done: number;
  notDone: number;
}

export function countTasks(tasks: Pick<OpsTask, 'status'>[]): OpsCounts {
  const of = (s: OpsTaskStatus) => tasks.filter((t) => t.status === s).length;
  return { total: tasks.length, todo: of('TODO'), progress: of('IN_PROGRESS'), done: of('DONE'), notDone: of('NOT_DONE') };
}

/** A report from the team, for the schedule maker: who said what about which task, and when. */
export interface OpsUpdate {
  employeeId: number;
  employeeName: string;
  date: string;
  task: OpsTask;
}

/** Everything the team reported on the board's week (a status or a note), the latest first. */
export function boardUpdates(board: Pick<OpsBoard, 'rows'>): OpsUpdate[] {
  const out: OpsUpdate[] = [];
  for (const row of board.rows) {
    for (const day of row.days) {
      for (const task of day.tasks) {
        if (task.statusAt) out.push({ employeeId: row.employeeId, employeeName: row.name, date: day.date, task });
      }
    }
  }
  return out.sort((a, b) => (b.task.statusAt ?? '').localeCompare(a.task.statusAt ?? ''));
}

/** "Just now", "12 min ago", "3 h ago", then the day ("Dec 28"). */
export function timeAgo(iso: string | null, now = new Date()): string {
  if (!iso) return '';
  const then = new Date(iso);
  const minutes = Math.floor((now.getTime() - then.getTime()) / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  return then.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** A day with nothing on it: no store and no task. */
export function isEmptyDay(day: OpsDay): boolean {
  return day.stores.length === 0 && day.tasks.length === 0;
}
