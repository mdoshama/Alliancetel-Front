import { describe, expect, it } from 'vitest';
import { OpsBoard, OpsTask, OpsTaskStatus } from '../../core/models';
import { boardUpdates, countTasks, isEmptyDay, timeAgo } from './ops-board';

const task = (id: number, status: OpsTaskStatus, statusAt: string | null = null): OpsTask =>
  ({ id, title: 'Task ' + id, storeId: null, storeName: null, storeColor: null, status, note: null, statusAt, statusBy: null });

describe('operations board', () => {
  it('counts tasks by where they stand', () => {
    expect(countTasks([task(1, 'TODO'), task(2, 'IN_PROGRESS'), task(3, 'DONE'), task(4, 'DONE'), task(5, 'NOT_DONE')]))
      .toEqual({ total: 5, todo: 1, progress: 1, done: 2, notDone: 1 });
    expect(countTasks([]).total).toBe(0);
  });

  it('lists what the team reported, the latest first, and leaves out what nobody reported on', () => {
    const day = (date: string, tasks: OpsTask[]) => ({ employeeId: 1, employeeName: 'Olga Plan', date, working: true, stores: [], tasks });
    const board = {
      rows: [
        { employeeId: 1, name: 'Olga Plan', role: 'OPERATIONS', areaId: 1, areaName: 'LA',
          days: [day('2026-12-28', [task(1, 'DONE', '2026-12-28T18:00:00Z'), task(2, 'TODO')]), day('2026-12-29', [task(3, 'IN_PROGRESS', '2026-12-29T17:00:00Z')])] },
      ],
    } as unknown as OpsBoard;
    expect(boardUpdates(board).map((u) => `${u.task.id}:${u.date}`)).toEqual(['3:2026-12-29', '1:2026-12-28']);
    expect(isEmptyDay(board.rows[0].days[0])).toBe(false);
    expect(isEmptyDay(day('2026-12-30', []))).toBe(true);
  });

  it('says how long ago in a few words', () => {
    const now = new Date('2026-12-31T20:00:00Z');
    expect(timeAgo('2026-12-31T19:59:40Z', now)).toBe('Just now');
    expect(timeAgo('2026-12-31T19:48:00Z', now)).toBe('12 min ago');
    expect(timeAgo('2026-12-31T17:00:00Z', now)).toBe('3 h ago');
    expect(timeAgo(null, now)).toBe('');
  });
});
