import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import {
  DirectMessageResult,
  MessageManyResult,
  NotificationItem,
  NotificationChannel,
  NotificationStatus,
  WhatsAppStatus,
  ApproveManyResult,
  ChangeRequest,
  VisitStore,
  OpsDay,
  OpsBoard,
  OpsDayRequest,
  OpsTask,
  OpsTaskStatus,
  BorrowCandidate,
  Area,
  AreaRequest,
  SubArea,
  CreateDayOffRequest,
  Credentials,
  DayOffFilter,
  DayOffPageFilter,
  DayOffImpact,
  TakenDay,
  DayOffRequest,
  DayOfWeek,
  DayType,
  Employee,
  EmployeeFilter,
  EmployeePageFilter,
  Page,
  EmployeeRequest,
  Schedule,
  Store,
  StoreClosure,
  StoreRequest,
  UpcomingBirthday,
  RequestWindow,
  BringCandidate,
  CameraPreview,
  StoreLogRequest,
  StoreLogView,
  TimeClockDay,
  PenaltyRule,
  PenaltyTotal,
  TimeStats,
  Lateness,
  OutReason,
  TimeClockRow,
  TimeSheetImport,
  PortalMode,
  WeekRequestStatus,
  PastWeekAccess,
  ExtraDaysOff,
  ExtraDaysMoved,
  PastWeekStatus,
  DayOffSuggestion,
  DraftSummary,
  ScheduleKind,
} from './models';

function toParams(filter: object): HttpParams {
  let params = new HttpParams();
  for (const [key, value] of Object.entries(filter)) {
    if (value !== null && value !== undefined && value !== '') {
      params = params.set(key, String(value));
    }
  }
  return params;
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);
  private readonly base = '/api';

  // Areas
  areas(): Observable<Area[]> {
    return this.http.get<Area[]>(`${this.base}/areas`);
  }
  createArea(body: AreaRequest): Observable<Area> {
    return this.http.post<Area>(`${this.base}/areas`, body);
  }
  updateArea(id: number, body: AreaRequest): Observable<Area> {
    return this.http.put<Area>(`${this.base}/areas/${id}`, body);
  }
  deleteArea(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/areas/${id}`);
  }

  // Change requests (Area Managers ask; the area's managers and admins answer)
  changeRequests(areaId?: number | null): Observable<ChangeRequest[]> {
    return this.http.get<ChangeRequest[]>(`${this.base}/change-requests`, { params: areaId != null ? { areaId } : {} });
  }
  changeRequestsOpen(areaId?: number | null): Observable<{ open: number }> {
    return this.http.get<{ open: number }>(`${this.base}/change-requests/open-count`, {
      params: areaId != null ? { areaId } : {},
    });
  }
  createChangeRequest(body: {
    weekStart: string;
    workDate: string | null;
    message: string | null;
    /** A draft: proposed days (optional). */
    changes?: { employeeId: number; date: string; type: 'WORK' | 'OFF'; storeId: number | null }[];
  }): Observable<ChangeRequest> {
    return this.http.post<ChangeRequest>(`${this.base}/change-requests`, body);
  }
  /** `apply`: also make a draft's proposed days on the schedule (all or nothing). */
  decideChangeRequest(id: number, done: boolean, reply: string | null, apply = false): Observable<ChangeRequest> {
    return this.http.post<ChangeRequest>(`${this.base}/change-requests/${id}/decide`, { done, reply, apply });
  }
  cancelChangeRequest(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/change-requests/${id}`);
  }

  // Bringing someone in from another area for a day (Market Managers and admins)
  borrowCandidates(areaId: number, date: string): Observable<BorrowCandidate[]> {
    return this.http.get<BorrowCandidate[]>(`${this.base}/schedules/borrow-candidates`, { params: { areaId, date } });
  }
  borrowForDay(scheduleId: number, employeeId: number, date: string, storeId: number): Observable<Schedule> {
    return this.http.post<Schedule>(`${this.base}/schedules/${scheduleId}/borrow`, { employeeId, date, storeId });
  }
  sendBorrowedBack(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/schedules/borrowed/${id}`);
  }

  /** Every active store in every area: where Operations and Trainers can be sent. */
  visitStores(): Observable<VisitStore[]> {
    return this.http.get<VisitStore[]>(`${this.base}/stores/visit-options`);
  }

  /** Operations people: the store they visit on a work day (null clears it). */
  setScheduleVisit(scheduleId: number, entryId: number, storeId: number | null): Observable<Schedule> {
    return this.http.put<Schedule>(`${this.base}/schedules/${scheduleId}/entries/${entryId}/visit`, { storeId });
  }

  // Operations people: the stores they go to each day and their task lists

  /** Schedule makers: someone's day as planned, with what they reported on each task. */
  /** Schedule makers: the Operations board, everyone's week with stores, tasks and reports. */
  opsBoard(weekStart: string | null): Observable<OpsBoard> {
    return this.http.get<OpsBoard>(`${this.base}/ops/board`, { params: toParams({ weekStart }) });
  }
  opsDay(employeeId: number, date: string): Observable<OpsDay> {
    return this.http.get<OpsDay>(`${this.base}/ops/days/${employeeId}/${date}`);
  }

  /** Schedule makers: the day's stores and task list. The person themselves: the stores only. */
  saveOpsDay(employeeId: number, date: string, request: OpsDayRequest): Observable<OpsDay> {
    return this.http.put<OpsDay>(`${this.base}/ops/days/${employeeId}/${date}`, request);
  }

  /** The signed-in person's own days (stores and tasks), this week and next. */
  myOpsDays(): Observable<OpsDay[]> {
    return this.http.get<OpsDay[]>(`${this.base}/ops/mine`);
  }

  /** Report on a task: done, not done, a note (a null status keeps the current one). */
  updateOpsTask(taskId: number, status: OpsTaskStatus | null, note: string | null): Observable<OpsTask> {
    return this.http.patch<OpsTask>(`${this.base}/ops/tasks/${taskId}`, { status, note });
  }

  // Sub areas (groups inside a big area)
  subAreas(areaId: number): Observable<SubArea[]> {
    return this.http.get<SubArea[]>(`${this.base}/areas/${areaId}/sub-areas`);
  }
  createSubArea(areaId: number, name: string): Observable<SubArea> {
    return this.http.post<SubArea>(`${this.base}/areas/${areaId}/sub-areas`, { name });
  }
  renameSubArea(areaId: number, id: number, name: string): Observable<SubArea> {
    return this.http.put<SubArea>(`${this.base}/areas/${areaId}/sub-areas/${id}`, { name });
  }
  /** Puts several people and stores in one sub area at once (subAreaId 0 = none: floaters). */
  assignSubArea(areaId: number, body: { subAreaId: number; employeeIds: number[]; storeIds: number[] }): Observable<SubArea[]> {
    return this.http.post<SubArea[]>(`${this.base}/areas/${areaId}/sub-areas/assign`, body);
  }
  deleteSubArea(areaId: number, id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/areas/${areaId}/sub-areas/${id}`);
  }

  // Stores
  storeClosures(areaId: number): Observable<StoreClosure[]> {
    return this.http.get<StoreClosure[]>(`${this.base}/stores/closures`, { params: toParams({ areaId }) });
  }

  closeStores(body: { areaId: number; date: string; label: string | null; storeIds: number[] }): Observable<StoreClosure[]> {
    return this.http.post<StoreClosure[]>(`${this.base}/stores/closures`, body);
  }

  reopenStores(areaId: number, date: string, storeId?: number | null): Observable<StoreClosure[]> {
    return this.http.delete<StoreClosure[]>(`${this.base}/stores/closures`, { params: toParams({ areaId, date, storeId }) });
  }

  stores(areaId?: number | null): Observable<Store[]> {
    return this.http.get<Store[]>(`${this.base}/stores`, { params: toParams({ areaId }) });
  }
  createStore(body: StoreRequest): Observable<Store> {
    return this.http.post<Store>(`${this.base}/stores`, body);
  }
  updateStore(id: number, body: StoreRequest): Observable<Store> {
    return this.http.put<Store>(`${this.base}/stores/${id}`, body);
  }
  deleteStore(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/stores/${id}`);
  }

  // Employees
  employees(filter: EmployeeFilter = {}): Observable<Employee[]> {
    return this.http.get<Employee[]>(`${this.base}/employees`, { params: toParams(filter) });
  }
  /** One page of the staff list (server-side filters, search and paging). */
  employeesPage(filter: EmployeePageFilter = {}): Observable<Page<Employee>> {
    return this.http.get<Page<Employee>>(`${this.base}/employees/page`, { params: toParams(filter) });
  }
  /** Creates the employee and returns a one-time temporary password for their first sign-in. */
  createEmployee(body: EmployeeRequest, textLink = false): Observable<Credentials> {
    return this.http.post<Credentials>(`${this.base}/employees`, body, { params: toParams({ textLink }) });
  }
  /** Move someone to another store in their area (managers can do this for their own area). */
  /** primary: true = primary, false = secondary, undefined = keep. */
  changeHomeStore(id: number, storeId: number | null, primary?: boolean): Observable<Employee> {
    return this.http.patch<Employee>(`${this.base}/employees/${id}/home-store`, { storeId, primary: primary ?? null });
  }
  /** Days of the week someone is normally off (managers of their area, admins). */
  setRegularDaysOff(id: number, days: DayOfWeek[]): Observable<Employee> {
    return this.http.put<Employee>(`${this.base}/employees/${id}/regular-days-off`, { days });
  }
  /** How many days a week someone works, 1 to 7 (managers of their area, admins). */
  setWorkDays(id: number, days: number): Observable<Employee> {
    return this.http.put<Employee>(`${this.base}/employees/${id}/work-days`, { days });
  }
  /** New temporary password; also emails (and texts, if they agreed to texts or textLink) a set-password link. */
  resetPassword(id: number, textLink = false): Observable<Credentials> {
    return this.http.post<Credentials>(`${this.base}/employees/${id}/reset-password`, {}, { params: toParams({ textLink }) });
  }
  updateEmployee(id: number, body: EmployeeRequest): Observable<Employee> {
    return this.http.put<Employee>(`${this.base}/employees/${id}`, body);
  }
  /** Birthdays in the next `days` days (default 30), soonest first. */
  upcomingBirthdays(days = 30, areaId: number | null = null): Observable<UpcomingBirthday[]> {
    return this.http.get<UpcomingBirthday[]>(`${this.base}/employees/birthdays`, { params: toParams({ days, areaId }) });
  }
  deactivateEmployee(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/employees/${id}`);
  }

  // Day-off requests
  dayOffRequests(filter: DayOffFilter = {}): Observable<DayOffRequest[]> {
    return this.http.get<DayOffRequest[]>(`${this.base}/day-off-requests`, { params: toParams(filter) });
  }
  dayOffRequestsPage(filter: DayOffPageFilter = {}): Observable<Page<DayOffRequest>> {
    return this.http.get<Page<DayOffRequest>>(`${this.base}/day-off-requests/page`, { params: toParams(filter) });
  }
  /** The week people can ask for now and its Friday deadline. */
  dayOffWindow(): Observable<RequestWindow> {
    return this.http.get<RequestWindow>(`${this.base}/day-off-requests/window`);
  }
  /** Managers (their area) and admins: let employees ask up to a date; null = back to the usual window. */
  setOpenUntil(areaId: number, until: string | null): Observable<{ areaId: number; until: string | null; by: string | null }> {
    return this.http.put<{ areaId: number; until: string | null; by: string | null }>(
      `${this.base}/day-off-requests/open-until`, { areaId, until });
  }
  /**
   * Open or close day-off requests, or back to the Friday cycle (AUTO): for one area (managers; AUTO = follow the
   * company setting) or, without an area, every area (admins).
   */
  setRequestPortal(mode: PortalMode, areaId: number | null = null): Observable<RequestWindow> {
    return this.http.put<RequestWindow>(`${this.base}/day-off-requests/portal`, { mode, areaId });
  }
  createDayOff(body: CreateDayOffRequest): Observable<DayOffRequest[]> {
    return this.http.post<DayOffRequest[]>(`${this.base}/day-off-requests`, body);
  }
  takenDays(employeeId: number, from: string, to: string): Observable<TakenDay[]> {
    return this.http.get<TakenDay[]>(`${this.base}/day-off-requests/taken-days`, {
      params: { employeeId, from, to },
    });
  }
  dayOffImpact(id: number): Observable<DayOffImpact> {
    return this.http.get<DayOffImpact>(`${this.base}/day-off-requests/${id}/impact`);
  }
  approveDayOff(id: number, note?: string): Observable<DayOffRequest> {
    return this.http.post<DayOffRequest>(`${this.base}/day-off-requests/${id}/approve`, { note: note ?? null });
  }
  /** Approves many requests; with onlyIfCovered, ones that would leave a store short stay pending. */
  approveManyDaysOff(ids: number[], onlyIfCovered = true): Observable<ApproveManyResult> {
    return this.http.post<ApproveManyResult>(`${this.base}/day-off-requests/approve-many`, { ids, onlyIfCovered });
  }
  // WhatsApp messages
  notifications(filter: { areaId?: number | null; status?: NotificationStatus | null; channel?: NotificationChannel | null; page?: number; size?: number } = {}): Observable<Page<NotificationItem>> {
    return this.http.get<Page<NotificationItem>>(`${this.base}/notifications`, { params: toParams(filter) });
  }
  whatsappStatus(): Observable<WhatsAppStatus> {
    return this.http.get<WhatsAppStatus>(`${this.base}/notifications/status`);
  }
  /** A message to one person, by email, WhatsApp and text (whatever reaches them). */
  messagePerson(employeeId: number, message: string): Observable<DirectMessageResult> {
    return this.http.post<DirectMessageResult>(`${this.base}/notifications/direct`, { employeeId, message });
  }
  /** One message to several people ("{first}" becomes each one's first name). */
  messageMany(employeeIds: number[], message: string): Observable<MessageManyResult> {
    return this.http.post<MessageManyResult>(`${this.base}/notifications/direct-many`, { employeeIds, message });
  }
  announce(areaId: number, message: string): Observable<{ recipients: number; reachable: number }> {
    return this.http.post<{ recipients: number; reachable: number }>(`${this.base}/notifications/announce`, { areaId, message });
  }
  /** Admins only: remove one message from the history. */
  deleteNotification(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/notifications/${id}`);
  }
  /** Admins only: clear messages older than the given number of days (all areas, or one). */
  clearNotifications(olderThanDays: number, areaId: number | null = null): Observable<{ deleted: number }> {
    return this.http.delete<{ deleted: number }>(`${this.base}/notifications`, { params: toParams({ olderThanDays, areaId }) });
  }
  retryNotification(id: number): Observable<NotificationItem> {
    return this.http.post<NotificationItem>(`${this.base}/notifications/${id}/retry`, {});
  }
  rejectDayOff(id: number, note?: string): Observable<DayOffRequest> {
    return this.http.post<DayOffRequest>(`${this.base}/day-off-requests/${id}/reject`, { note: note ?? null });
  }
  /** Managers/admins: switch an approved request to rejected (or back); the reason is required. */
  /** Admins: people with more days off in a week than they normally get (nothing changes). */
  extraDaysOff(): Observable<ExtraDaysOff[]> {
    return this.http.get<ExtraDaysOff[]>(`${this.base}/day-off-requests/extra-days`);
  }
  /** Admins: moves those extra days to the emergency requests for a manager to decide. */
  moveExtraDaysOff(): Observable<ExtraDaysMoved> {
    return this.http.post<ExtraDaysMoved>(`${this.base}/day-off-requests/extra-days/move`, {});
  }
  changeDayOffDecision(id: number, status: 'APPROVED' | 'REJECTED', reason: string): Observable<DayOffRequest> {
    return this.http.post<DayOffRequest>(`${this.base}/day-off-requests/${id}/change-decision`, { status, reason });
  }
  /** Admins: the areas a Market Manager manages (besides their home area). */
  setManagedAreas(employeeId: number, areaIds: number[]): Observable<Employee> {
    return this.http.put<Employee>(`${this.base}/employees/${employeeId}/managed-areas`, { areaIds });
  }
  /** Moves a normal day off to another day of the same week (given straight away if that day has room). */
  moveDayOff(id: number, date: string): Observable<DayOffRequest> {
    return this.http.post<DayOffRequest>(`${this.base}/day-off-requests/${id}/move`, { date });
  }
  cancelDayOff(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/day-off-requests/${id}`);
  }

  // Weekly schedules
  /** Emits null when no schedule exists yet for that area and week (API returns 204). */
  schedule(areaId: number, weekStart: string): Observable<Schedule | null> {
    return this.http
      .get<Schedule>(`${this.base}/schedules`, { params: toParams({ areaId, weekStart }), observe: 'response' })
      .pipe(map((res) => (res.status === 204 ? null : res.body)));
  }
  /** Managers: the week's schedules (main and drafts built by hand), for the tabs. */
  scheduleDrafts(areaId: number, weekStart: string): Observable<DraftSummary[]> {
    return this.http.get<DraftSummary[]>(`${this.base}/schedules/drafts`, { params: toParams({ areaId, weekStart }) });
  }
  /** Managers: a draft built by hand (EMPTY or DAYS_OFF); null when it hasn't been started. */
  scheduleDraft(kind: ScheduleKind, areaId: number, weekStart: string): Observable<Schedule | null> {
    return this.http
      .get<Schedule>(`${this.base}/schedules/drafts/${kind}`, { params: toParams({ areaId, weekStart }), observe: 'response' })
      .pipe(map((res) => (res.status === 204 ? null : res.body)));
  }
  /** Starts (or starts over) a draft built by hand; the main schedule isn't touched. */
  createScheduleDraft(areaId: number, weekStart: string, kind: ScheduleKind): Observable<Schedule> {
    return this.http.post<Schedule>(`${this.base}/schedules/drafts`, { areaId, weekStart, kind });
  }
  /** "Schedule by System": built and kept current by the system until someone edits it; null when nothing to build. */
  systemSchedule(areaId: number, weekStart: string): Observable<Schedule | null> {
    return this.http
      .get<Schedule>(`${this.base}/schedules/system`, { params: toParams({ areaId, weekStart }), observe: 'response' })
      .pipe(map((res) => (res.status === 204 ? null : res.body)));
  }
  /** Builds "Schedule by System" again from scratch (changes made there are lost). */
  rebuildSystemSchedule(areaId: number, weekStart: string): Observable<Schedule> {
    return this.http.post<Schedule>(`${this.base}/schedules/system/rebuild`, { areaId, weekStart });
  }
  /** Day-off draft: every primary (or secondary) at their home store on their blank days. */
  fillScheduleRole(scheduleId: number, role: 'PRIMARY' | 'SECONDARY'): Observable<Schedule> {
    return this.http.post<Schedule>(`${this.base}/schedules/${scheduleId}/fill-role`, { role });
  }
  /** The system decides every blank day of a draft (same rules as Generate). */
  fillScheduleBlanks(scheduleId: number): Observable<Schedule> {
    return this.http.post<Schedule>(`${this.base}/schedules/${scheduleId}/fill-blanks`, {});
  }
  /** The time-clock sheet for a day (default today). */
  timeClock(areaId: number | null, date: string | null): Observable<TimeClockDay> {
    return this.http.get<TimeClockDay>(`${this.base}/time-clock`, { params: toParams({ areaId, date }) });
  }
  clockIn(body: { employeeId: number; date: string; time?: string | null; storeId?: number | null; note?: string | null }): Observable<TimeClockRow> {
    return this.http.post<TimeClockRow>(`${this.base}/time-clock/clock-in`, body);
  }
  /** Uploads the stores' time clock sheet: clocks in everyone on it for that day (NTID and clock-in time only). */
  importTimeSheet(date: string, file: File): Observable<TimeSheetImport> {
    const body = new FormData();
    body.append('file', file, file.name);
    return this.http.post<TimeSheetImport>(`${this.base}/time-clock/import`, body, { params: toParams({ date }) });
  }
  /** Who can be put to work at a store that day: store staff of every area (the store's own area first). */
  bringCandidates(storeId: number, date: string): Observable<BringCandidate[]> {
    return this.http.get<BringCandidate[]>(`${this.base}/time-clock/day/candidates`, { params: toParams({ storeId, date }) });
  }
  /** Puts someone from any area to work at a store that day (another area's person is brought in for the day). */
  bringToStore(body: { employeeId: number; date: string; storeId: number }): Observable<void> {
    return this.http.post<void>(`${this.base}/time-clock/day/bring`, body);
  }
  /** Sends back someone brought in from another area for the day. */
  sendBackFromStore(employeeId: number, date: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/time-clock/day/brought/${employeeId}`, { params: toParams({ date }) });
  }
  /** Each store's log for the day (cleaning, inventory, deposit). */
  storeLogs(areaId: number | null, date: string): Observable<StoreLogView[]> {
    return this.http.get<StoreLogView[]>(`${this.base}/time-clock/store-logs`, { params: toParams({ areaId, date }) });
  }
  saveStoreLog(storeId: number, date: string, body: StoreLogRequest): Observable<StoreLogView> {
    return this.http.put<StoreLogView>(`${this.base}/time-clock/store-logs/${storeId}/${date}`, body);
  }
  /** Reads the camera team's Excel sheet for one area and day and matches its names to people. Saves nothing. */
  cameraPreview(areaId: number, date: string, file: File): Observable<CameraPreview> {
    const body = new FormData();
    body.append('file', file, file.name);
    return this.http.post<CameraPreview>(`${this.base}/time-clock/camera/preview`, body, { params: toParams({ areaId, date }) });
  }
  /** Enters (or corrects) the camera time of someone's day. Their own clock-in (by NTID) is a separate record. */
  cameraClock(body: { employeeId: number; date: string; clockIn: string; clockOut: string | null }): Observable<TimeClockRow> {
    return this.http.put<TimeClockRow>(`${this.base}/time-clock/camera/entry`, body);
  }
  /** Someone's uniform on camera that day: right, or what is missing (both empty clears it). */
  cameraUniform(cameraEntryId: number, body: { ok: boolean | null; missing: string[] }): Observable<TimeClockRow> {
    return this.http.put<TimeClockRow>(`${this.base}/time-clock/camera/entry/${cameraEntryId}/uniform`, body);
  }
  /** Removes a camera time entered by mistake. */
  cameraRemove(cameraEntryId: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/time-clock/camera/entry/${cameraEntryId}`);
  }
  /** Gives a camera time to the people confirmed from the camera sheet; whoever has one already is left as they were. */
  cameraConfirm(date: string, entries: { employeeId: number; time: string }[]): Observable<{ date: string; saved: number; alreadyIn: number }> {
    return this.http.post<{ date: string; saved: number; alreadyIn: number }>(`${this.base}/time-clock/camera/confirm`, { date, entries });
  }
  clockOut(entryId: number, time: string | null): Observable<TimeClockRow> {
    return this.http.post<TimeClockRow>(`${this.base}/time-clock/${entryId}/clock-out`, { time });
  }
  correctTime(entryId: number, body: { clockIn: string; clockOut: string | null; note: string | null }): Observable<TimeClockRow> {
    return this.http.put<TimeClockRow>(`${this.base}/time-clock/${entryId}`, body);
  }
  deleteTime(entryId: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/time-clock/${entryId}`);
  }
  /** Admins set the late penalty rule (it applies to clock-ins from then on). */
  savePenaltyRule(body: Omit<PenaltyRule, 'updatedBy' | 'updatedAt'>): Observable<PenaltyRule> {
    return this.http.put<PenaltyRule>(`${this.base}/time-clock/penalty-rule`, body);
  }
  /** Admins excuse one late penalty, or charge it again. */
  waivePenalty(entryId: number, waived: boolean, note: string | null): Observable<TimeClockRow> {
    return this.http.post<TimeClockRow>(`${this.base}/time-clock/${entryId}/penalty`, { waived, note });
  }
  /** The signed-in person's own late days and penalties in a month ("2026-12"; this month when null). */
  myLateness(month: string | null): Observable<Lateness> {
    return this.http.get<Lateness>(`${this.base}/time-clock/mine`, { params: toParams({ month }) });
  }
  /** The late penalty rule in force. */
  penaltyRule(): Observable<PenaltyRule> {
    return this.http.get<PenaltyRule>(`${this.base}/time-clock/penalty-rule`);
  }
  /** Admins and the area's managers: one person's late days and penalties in a month. */
  lateness(employeeId: number, month: string | null): Observable<Lateness> {
    return this.http.get<Lateness>(`${this.base}/time-clock/lateness`, { params: toParams({ employeeId, month }) });
  }
  /** The month's timing statistics: on time and late, by area, store, weekday and person. */
  timeStats(areaId: number | null, month: string | null): Observable<TimeStats> {
    return this.http.get<TimeStats>(`${this.base}/time-clock/stats`, { params: toParams({ areaId, month }) });
  }
  /** The month's penalties: a line per person who was late. */
  penalties(areaId: number | null, month: string | null): Observable<PenaltyTotal[]> {
    return this.http.get<PenaltyTotal[]>(`${this.base}/time-clock/penalties`, { params: toParams({ areaId, month }) });
  }
  /** Someone scheduled isn't coming in; optionally who covers at their store. */
  markOut(body: { employeeId: number; date: string; reason: OutReason; coverEmployeeId?: number | null; note?: string | null }): Observable<void> {
    return this.http.post<void>(`${this.base}/time-clock/day/out`, body);
  }
  /** Puts someone to work at a store that day (covering, moved, back on). */
  placeOnDay(body: { employeeId: number; date: string; storeId: number }): Observable<void> {
    return this.http.post<void>(`${this.base}/time-clock/day/place`, body);
  }
  /** Sends the day's changes to the people whose days changed. */
  publishDayChanges(areaId: number | null, date: string): Observable<{ people: number }> {
    return this.http.post<{ people: number }>(`${this.base}/time-clock/day/publish`, { areaId, date });
  }
  /** Managers: who has sent their day-off request for the week. */
  /** Managers and admins: someone works all 7 days of that week (on), or back to their usual days (off). */
  setFullWeek(employeeId: number, weekStart: string, on: boolean): Observable<WeekRequestStatus> {
    return this.http.post<WeekRequestStatus>(`${this.base}/schedules/requests/full-week`, { employeeId, weekStart, on });
  }
  /** Whether a week that has passed is locked for you, and the latest request to open it. */
  pastWeekStatus(areaId: number, weekStart: string): Observable<PastWeekStatus> {
    return this.http.get<PastWeekStatus>(`${this.base}/schedules/past-week-access`, { params: { areaId, weekStart } });
  }
  /** Managers: ask an admin to open a week that has passed. */
  askPastWeekAccess(areaId: number, weekStart: string, reason: string): Observable<PastWeekAccess> {
    return this.http.post<PastWeekAccess>(`${this.base}/schedules/past-week-access`, { areaId, weekStart, reason });
  }
  /** Admins: requests to open past weeks, waiting for a decision. */
  pendingPastWeekAccess(): Observable<PastWeekAccess[]> {
    return this.http.get<PastWeekAccess[]>(`${this.base}/schedules/past-week-access/pending`);
  }
  /** Admins: open the week (for "hours", 24 by default) or turn the request down. */
  decidePastWeekAccess(id: number, approve: boolean, note?: string | null, hours?: number): Observable<PastWeekAccess> {
    return this.http.post<PastWeekAccess>(`${this.base}/schedules/past-week-access/${id}/decide`, {
      approve,
      note: note ?? null,
      hours: hours ?? null,
    });
  }
  /** Admins: lock an opened week again. */
  lockPastWeek(id: number): Observable<PastWeekAccess> {
    return this.http.post<PastWeekAccess>(`${this.base}/schedules/past-week-access/${id}/lock`, {});
  }
  weekRequests(areaId: number, weekStart: string): Observable<WeekRequestStatus> {
    return this.http.get<WeekRequestStatus>(`${this.base}/schedules/requests`, { params: { areaId, weekStart } });
  }
  /** Managers: a suggested day off for everyone without a request (or turned down). */
  suggestDaysOff(areaId: number, weekStart: string): Observable<DayOffSuggestion[]> {
    return this.http.post<DayOffSuggestion[]>(`${this.base}/schedules/requests/suggest`, {}, { params: { areaId, weekStart } });
  }
  /** Managers: gives the chosen days off (approved; each person is told). */
  assignDaysOff(areaId: number, items: { employeeId: number; date: string }[]): Observable<DayOffRequest[]> {
    return this.http.post<DayOffRequest[]>(`${this.base}/schedules/requests/apply`, { areaId, items });
  }
  /** force: a manager or admin generating before everyone's requests are in. */
  generateSchedule(areaId: number, weekStart: string, force = false): Observable<Schedule> {
    return this.http.post<Schedule>(`${this.base}/schedules/generate`, { areaId, weekStart, force });
  }
  /** Throws the week's schedule away (draft or published) so it can be generated again from scratch. */
  resetSchedule(scheduleId: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/schedules/${scheduleId}`);
  }
  updateScheduleEntry(scheduleId: number, entryId: number, type: DayType, storeId: number | null = null): Observable<Schedule> {
    return this.http.patch<Schedule>(`${this.base}/schedules/${scheduleId}/entries/${entryId}`, { type, storeId });
  }
  /** Two people trade their assignment (store and work/off) on the same day. */
  swapEntries(scheduleId: number, entryIdA: number, entryIdB: number): Observable<Schedule> {
    return this.http.post<Schedule>(`${this.base}/schedules/${scheduleId}/swap`, { entryIdA, entryIdB });
  }  /** Drag and drop: two days trade places (any person, any day); storeId puts the dragged work day at a store. */
  exchangeDays(scheduleId: number, fromEntryId: number, toEntryId: number, storeId?: number): Observable<Schedule> {
    return this.http.post<Schedule>(`${this.base}/schedules/${scheduleId}/exchange`, {
      fromEntryId,
      toEntryId,
      storeId: storeId ?? null,
    });
  }

  /** Re-run automatic store assignment on a draft; days set by hand are kept. */
  autoAssignStores(scheduleId: number): Observable<Schedule> {
    return this.http.post<Schedule>(`${this.base}/schedules/${scheduleId}/auto-assign-stores`, {});
  }
  /** Send someone to a store for every day they work this week. */
  moveForWeek(scheduleId: number, employeeId: number, storeId: number): Observable<Schedule> {
    return this.http.post<Schedule>(`${this.base}/schedules/${scheduleId}/move-for-week`, { employeeId, storeId });
  }
  /** "Save draft": a checkpoint so the manager can stop here and carry on later. */
  saveDraft(scheduleId: number): Observable<Schedule> {
    return this.http.post<Schedule>(`${this.base}/schedules/${scheduleId}/save-draft`, {});
  }
  /** "Add people where needed": move someone who works that day to a short store (never someone who is off). */
  addToStore(scheduleId: number, entryId: number, storeId: number): Observable<Schedule> {
    return this.http.post<Schedule>(`${this.base}/schedules/${scheduleId}/add-to-store`, { entryId, storeId });
  }
  publishSchedule(scheduleId: number): Observable<Schedule> {
    return this.http.post<Schedule>(`${this.base}/schedules/${scheduleId}/publish`, {});
  }
  revertSchedule(scheduleId: number): Observable<Schedule> {
    return this.http.post<Schedule>(`${this.base}/schedules/${scheduleId}/revert-to-draft`, {});
  }
}
