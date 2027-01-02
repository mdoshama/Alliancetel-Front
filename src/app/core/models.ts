export type Role = 'ADMIN' | 'MANAGER' | 'MARKET_MANAGER' | 'AREA_MANAGER' | 'EMPLOYEE' | 'OPERATIONS' | 'TRAINER' | 'BACK_OFFICE';
export type DayOffStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
/** UNSET: not decided yet, a blank day in a draft a manager builds by hand. */
export type DayType = 'WORK' | 'OFF' | 'REQUESTED_OFF' | 'UNSET';
/** The week's main schedule, or one of the drafts built by hand next to it. */
export type ScheduleKind = 'SYSTEM' | 'MAIN' | 'EMPTY' | 'DAYS_OFF';

/** One of the week's schedules, for the tabs. */
export interface DraftSummary {
  id: number;
  kind: ScheduleKind;
  status: ScheduleStatus;
  blankDays: number;
  updatedAt: string;
  /** Saved (or published) at least once. */
  saved?: boolean;
  /** Published at least once (even if it is a draft again now, to be changed). */
  everPublished?: boolean;
}
export type ScheduleStatus = 'DRAFT' | 'PUBLISHED';
export type StoreRole = 'PRIMARY' | 'SECONDARY' | 'FLOATER';

export const STORE_ROLE_LABELS: Record<StoreRole, string> = {
  PRIMARY: 'Primary',
  SECONDARY: 'Secondary',
  FLOATER: 'Floater',
};

export const STORE_ROLE_HELP: Record<StoreRole, string> = {
  PRIMARY: 'Always at their home store; only moved by hand',
  SECONDARY: 'Home store, but auto-fill can send them to cover other stores',
  FLOATER: 'No home store; auto-fill places them where needed',
};

export interface Area {
  id: number;
  name: string;
  description: string | null;
  active: boolean;
  employeeCount: number;
  /** Employees here can ask for days off up to this date (a manager opened it further ahead); null = usual window. */
  requestsOpenUntil?: string | null;
  requestsOpenedBy?: string | null;
  /** The area's sub areas, A to Z (managers and admins only); empty when the area isn't split. */
  subAreas?: SubAreaRef[];
}

/** A group inside a big area. The area still has one schedule; this is a label on its people and stores. */
export interface SubAreaRef {
  id: number;
  name: string;
  /** Active people and stores in it (on the areas list). */
  employeeCount?: number;
  storeCount?: number;
}

export interface SubArea extends SubAreaRef {
  areaId: number;
  employeeCount: number;
  storeCount: number;
}

export interface AreaRequest {
  name: string;
  description: string | null;
  active: boolean;
}

export type DayOfWeek = 'MONDAY' | 'TUESDAY' | 'WEDNESDAY' | 'THURSDAY' | 'FRIDAY' | 'SATURDAY' | 'SUNDAY';

/** Opening hours on one weekday; times are "HH:mm" (the API may add ":ss"). */
export interface DayHours {
  day: DayOfWeek;
  opensAt: string | null;
  closesAt: string | null;
  closed: boolean;
  /** Fewest people needed this weekday when it differs from the store's usual minimum; null/absent = the usual. */
  minStaff?: number | null;
}

export interface Store {
  id: number;
  areaId: number;
  areaName: string;
  name: string;
  code: string | null;
  /** Short code if set, otherwise the name. */
  label: string;
  address: string | null;
  /** Fewest people needed on any day; 0 = no minimum. */
  minStaffPerDay: number;
  active: boolean;
  employeeCount: number;
  /** Seven entries, Monday first. Days never set are 10:00–20:00. */
  hours: DayHours[];
  /** Hex color like "#2563EB" used for the store on the schedule. */
  color: string;
  /** Most floaters auto-fill sends here on one day; 0 = no limit. */
  maxFloatersPerDay: number;
  /** The sub area the store is in; null = none. */
  subAreaId?: number | null;
  subAreaName?: string | null;
}

export interface StoreRequest {
  areaId: number;
  name: string;
  code: string | null;
  address: string | null;
  minStaffPerDay: number;
  active: boolean;
  /** Leave out to keep the current hours. */
  hours?: DayHours[];
  /** Leave out to keep the current color. */
  color?: string;
  /** Most floaters auto-fill sends here on one day (0 = no limit); leave out to keep the current limit. */
  maxFloatersPerDay?: number;
  /** The store's sub area: 0 = none; leave out to keep the current one. */
  subAreaId?: number;
}

export interface Employee {
  id: number;
  employeeCode: string;
  firstName: string;
  lastName: string;
  fullName: string;
  /** Null when they sign in with their phone number. */
  email: string | null;
  phone: string | null;
  role: Role;
  areaId: number | null;
  areaName: string | null;
  homeStoreId: number | null;
  homeStoreName: string | null;
  /** Primary or secondary at the home store; floater without one. */
  storeRole: StoreRole;
  workDaysPerWeek: number;
  active: boolean;
  loginEnabled: boolean;
  lastLoginAt: string | null;
  /** Agreed to WhatsApp schedule updates. */
  whatsappOptIn: boolean;
  /** Gets schedule updates by email. */
  emailOptIn: boolean;
  /** Agreed to text messages (only they can turn it on). */
  smsOptIn: boolean;
  /** Date of birth 'yyyy-MM-dd', or null when not on file. */
  birthDate: string | null;
  /** Stores auto-fill may send them to when they float or cover (empty = any store in the area). */
  floatStoreIds: number[];
  floatStoreNames: string[];
  /** Works shifts and is on the schedule (a manager who only manages is not). */
  onSchedule: boolean;
  /** The admin who recorded their agreement to texts (null if they turned texts on themselves). */
  smsConsentBy: string | null;
  smsConsentAt: string | null;
  /** Days of the week they're normally off (reserved for them when a week opens), Monday first. */
  regularDaysOff?: DayOfWeek[];
  /** In training: shown as "Trainee" (an employee). */
  trainee?: boolean;
  /** Their sub area inside the area; null = none (floats across the area). */
  subAreaId?: number | null;
  subAreaName?: string | null;
  /** A manager or Market Manager who also acts as Operations. */
  operations?: boolean;
  /** An employee any area's manager can bring in for a day. */
  universalFloater?: boolean;
  /** On the schedule without a store (Operations, or a manager acting as Operations): just Work or Off. */
  storeless?: boolean;
  /** Market Managers: the areas they manage besides their home area. */
  managedAreaIds?: number[];
  managedAreaNames?: string[];
}

/** A coming birthday, for the dashboard and the staff list (admins: everyone; managers: their area). */
export interface UpcomingBirthday {
  employeeId: number;
  fullName: string;
  role: Role;
  areaId: number | null;
  areaName: string | null;
  homeStoreName: string | null;
  birthDate: string;
  /** The date it falls on next ('yyyy-MM-dd'); Feb 29 birthdays fall on Feb 28 outside leap years. */
  nextBirthday: string;
  /** 0 = today. */
  daysUntil: number;
  /** The age they turn that day. */
  turning: number;
}

/** Returned once when an account is created or its password is reset. */
/** The weekly day-off request window ('yyyy-MM-dd' dates). */
export interface RequestWindow {
  /** The window applies to people asking for themselves (emergencies are exempt). */
  enabled: boolean;
  weekStart: string;
  weekEnd: string;
  /** The Friday it closes. */
  deadline: string;
  /** The Saturday the following week opens. */
  nextOpens: string;
  oneEmergencyPerMonth: boolean;
  emergencyUsedThisMonth: boolean;
  /** AUTO = Friday cycle; OPEN / CLOSED = set by an admin. */
  mode: PortalMode;
  /** Mondays of the weeks taking requests right now (empty when closed). */
  openWeeks: string[];
  changedBy: string | null;
  changedAt: string | null;
  /** Days off are reserved for everyone when a week opens. */
  reservations: boolean;
  /** Their area takes requests up to this date (opened further ahead by a manager), and who opened it. */
  openUntil?: string | null;
  openUntilBy?: string | null;
  /** Days in the coming weeks on which every store of their area is closed (a holiday): everyone is off. */
  closedDates?: string[];
  /** The last date someone asking for themselves can pick. */
  lastDate?: string | null;
  /** Weeks (Mondays) whose schedule is already published in their area: the day off it gives stays there. */
  publishedWeeks?: string[];
  /** The mode is the area's own (its manager or an admin opened or closed it there), and which area. */
  areaOwn?: boolean;
  areaId?: number | null;
}

export type PortalMode = 'AUTO' | 'OPEN' | 'CLOSED';

export type WeekRequestState = 'MISSING' | 'PENDING' | 'APPROVED' | 'DENIED' | 'RESERVED' | 'FULL_WEEK';

export interface WeekRequestPerson {
  employeeId: number;
  name: string;
  homeStoreName: string | null;
  state: WeekRequestState;
  dates: string[];
  /** Days off they normally take a week (7 − work days). */
  daysOffNeeded: number;
  /** Pending or approved days off this week. */
  daysOffAsked: number;
  /** Their phone (international form), so a manager can call people who haven't picked. */
  phone?: string | null;
  /** Only the days they asked for themselves (not a regular day, a day the system picked or one a manager gave). */
  askedDates?: string[];
}

/** How a direct message went out: the ways it was sent and the ones that couldn't, with why. */
export interface DirectMessageResult {
  sentBy: string[];
  notSentBy: string[];
}

/** One message to several people: who got it, and who couldn't be reached (with why). */
export interface MessageManyResult {
  sent: string[];
  notReached: { name: string; reason: string }[];
}

/** Who has sent their day-off request for a week (managers). */
/** A manager asking an admin to open a week that has passed. */
export interface PastWeekAccess {
  id: number;
  areaId: number;
  areaName: string;
  weekStart: string;
  requestedById: number;
  requestedByName: string;
  reason: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  requestedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  openUntil: string | null;
  /** Approved and still within its time. */
  open: boolean;
  note: string | null;
}

/** A week that has passed is locked for managers until an admin opens it. */
export interface PastWeekStatus {
  passed: boolean;
  locked: boolean;
  request: PastWeekAccess | null;
}

export interface WeekRequestStatus {
  weekStart: string;
  total: number;
  sent: number;
  missing: WeekRequestPerson[];
  denied: WeekRequestPerson[];
  /** Asked, but for fewer days than they normally take off. */
  fewer: WeekRequestPerson[];
  /** Haven't picked yet; have the days the system reserved. */
  reserved: WeekRequestPerson[];
  others: WeekRequestPerson[];
  /** The week is still taking requests. */
  requestsOpen: boolean;
  /** Shifts the stores need against the shifts the team can work, and each day with the days off so far. */
  capacity: WeekCapacity;
  /** Working all 7 days this week (a manager or admin decided). */
  fullWeek: WeekRequestPerson[];
  /** Get their regular day(s) off this week (nothing else asked for). */
  regular?: WeekRequestPerson[];
  /** Nothing to ask for this week: the day every store is closed (a holiday) is their day off. */
  holidayOnly?: WeekRequestPerson[];
}

export interface WeekCapacity {
  shiftsNeeded: number;
  shiftsAvailable: number;
  /** Days off the team takes in a normal week (7 − work days, for everyone). */
  daysOffToGive: number;
  days: DayCapacity[];
}

/** One day: people working with the days off so far, and shifts the stores still can't fill (with which stores). */
export interface DayCapacity {
  date: string;
  needed: number;
  working: number;
  off: number;
  shortBy: number;
  shortStores: string[];
}

/** A suggested day off for someone without a request (or whose request was turned down). */
export interface DayOffSuggestion {
  employeeId: number;
  name: string;
  homeStoreName: string | null;
  state: WeekRequestState;
  date: string;
  /** Every day of the week, most convenient first. */
  options: string[];
  reason: string;
  /** Which of their days off this is (e.g. 2 of 2). */
  dayNumber: number;
  daysNeeded: number;
}

export interface Credentials {
  employee: Employee;
  temporaryPassword: string;
  /** A set-password link was emailed / texted to them. */
  linkEmailed?: boolean;
  linkTexted?: boolean;
  /** Why the link wasn't (fully) sent, if it wasn't. */
  linkNote?: string | null;
}

/** Who a set-password link is for. */
export interface SetupLinkInfo {
  firstName: string;
  email: string;
  /** Welcome link for a new account (false: password reset). */
  newAccount: boolean;
}

export interface Me {
  id: number;
  employeeCode: string;
  fullName: string;
  /** Null when they sign in with their phone number. */
  email: string | null;
  role: Role;
  areaId: number | null;
  areaName: string | null;
  /** Where they normally work (null for floaters and most admins). */
  homeStoreId?: number | null;
  homeStoreName?: string | null;
  mustChangePassword: boolean;
  /** International form, e.g. +16195550142. */
  phone?: string | null;
  /** Gets schedule updates on WhatsApp. */
  whatsappOptIn?: boolean;
  /** Gets schedule updates by email (on unless turned off). */
  emailOptIn?: boolean;
  /** Gets schedule updates by text message. */
  smsOptIn?: boolean;
  /** Date of birth 'yyyy-MM-dd', or null when not on file. */
  birthDate?: string | null;
  /** Days they work in a normal week (7 minus their usual days off). */
  workDaysPerWeek?: number;
  /** Their regular days off, the same every week (e.g. 'TUESDAY'). A day they ask for replaces it that week. */
  regularDaysOff?: string[];
  /** On the weekly schedule (false for managers who only manage). */
  worksShifts?: boolean;
  /** Areas they manage: a manager's own; a Market Manager's home area and the ones an admin assigned. */
  managedAreas?: { id: number; name: string }[];
}

export interface LoginResponse {
  token: string;
  expiresAt: string;
  user: Me;
}

export interface EmployeeRequest {
  employeeCode: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  role: Role;
  areaId: number | null;
  homeStoreId: number | null;
  workDaysPerWeek: number;
  active: boolean;
  /** Primary (true) or secondary (false) at the home store. */
  primaryAtStore?: boolean;
  /** Agreed to WhatsApp schedule updates (needs a phone number). */
  whatsappOptIn?: boolean;
  emailOptIn?: boolean;
  /** Date of birth 'yyyy-MM-dd' (optional), for birthday reminders. */
  birthDate?: string | null;
  /** Stores they may float to (empty = any store in the area). */
  floatStoreIds?: number[];
  /** Managers: works shifts and is on the schedule (false = only manages). */
  onSchedule?: boolean;
  /** Text-message updates: only an admin can turn them on for someone (they agreed); null keeps it. */
  smsOptIn?: boolean;
  trainee?: boolean;
  /** Their sub area: 0 = none (floats across the area); leave out to keep the current one. */
  subAreaId?: number;
  /** Managers and Market Managers: also acts as Operations (Work or Off on the schedule, no store). */
  operations?: boolean;
  /** Employees: a universal floater (no home store); leave out to keep the current setting. */
  universalFloater?: boolean;
}

export interface EmployeeFilter {
  areaId?: number | null;
  role?: Role | null;
  active?: boolean | null;
  q?: string | null;
}

/** Filters for the paged staff list. */
export interface EmployeePageFilter extends EmployeeFilter, PageParams {
  storeId?: number | null;
  storeRole?: StoreRole | null;
  /** 0 = people with no sub area. */
  subAreaId?: number | null;
  sort?: 'name' | 'code' | 'role' | null;
}

/** Which page to fetch: page starts at 0. */
export interface PageParams {
  page?: number;
  size?: number;
}

/** One page of a list from the server. */
export interface Page<T> {
  content: T[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
}

export interface DayOffRequest {
  id: number;
  employeeId: number;
  employeeCode: string;
  employeeName: string;
  areaId: number | null;
  areaName: string | null;
  date: string;
  dayOfWeek: string;
  reason: string | null;
  /** Urgent request: allowed even when a colleague at the same store is off, outside the weekly limit. */
  emergency: boolean;
  status: DayOffStatus;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
  /** Set when a manager or admin changed the decision later: the earlier decision, who, why and when. */
  previousStatus?: DayOffStatus | null;
  decisionChangedBy?: string | null;
  decisionChangeReason?: string | null;
  decisionChangedAt?: string | null;
  /** After approval: how that week's existing schedule was updated. */
  scheduleUpdate?: string | null;
  /** Reserved by the system when the week opened; asking for another day swaps it automatically. */
  reserved?: boolean;
  /** Reserved because it is one of their regular days off. */
  regular?: boolean;
  /** Emergencies (managers and admins): the person's other days off that same week. */
  weekDaysOff?: WeekDayOff[] | null;
  /** Who decided: a manager's or admin's name, "System" when it was automatic, null while waiting. */
  reviewedBy?: string | null;
  /** A day the system would give, waiting with their emergency for a manager to decide. */
  heldForEmergency?: boolean;
  /** Their phone (+1…), for a manager to call and confirm. */
  employeePhone?: string | null;
  /** Screen only: another day off that week shown next to their emergency (from weekDaysOff). */
  companion?: WeekDayOff['kind'];
}

/** Someone with more days off in a week than they normally get; the extra ones can move to emergency requests. */
export interface ExtraDaysOff {
  employeeId: number;
  employeeName: string;
  areaName: string | null;
  workDaysPerWeek: number;
  weekStart: string;
  kept: WeekDayOff[];
  extra: WeekDayOff[];
}

export interface ExtraDaysMoved {
  people: number;
  days: number;
  moved: ExtraDaysOff[];
}

/** Another day off the same person has that week. */
export interface WeekDayOff {
  id: number;
  date: string;
  /** REGULAR (usual day), SYSTEM (the system gave it), ASKED (they asked for it) or EMERGENCY. */
  kind: 'REGULAR' | 'SYSTEM' | 'ASKED' | 'EMERGENCY';
  status: DayOffStatus;
  /** Who decided: "System", a manager's / admin's name, or null while waiting. */
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  /** When it was asked for (or reserved). */
  createdAt?: string | null;
  heldForEmergency?: boolean;
}

export type ImpactLevel = 'OK' | 'TIGHT' | 'SHORT';

export interface Shortage {
  storeName: string;
  date: string;
  scheduled: number;
  required: number;
}

/** What approving a day off would do to staffing that week. */
export interface DayOffImpact {
  requestId: number;
  employeeName: string;
  date: string;
  level: ImpactLevel;
  summary: string;
  workingBefore: number;
  workingAfter: number;
  neededThatDay: number;
  /** Their regular day off that becomes a work day instead. */
  replacementWorkDay: string | null;
  scheduleStatus: ScheduleStatus | null;
  alreadyOff: string[];
  alsoRequested: string[];
  /** Colleagues at the same home store who are off (or asked to be) that day. */
  sameStoreOff: string[];
  emergency: boolean;
  newShortages: Shortage[];
  existingShortages: number;
}

export interface CreateDayOffRequest {
  employeeId: number;
  dates: string[];
  reason: string | null;
  emergency?: boolean;
  /** Managers and admins, for someone else: approved now, skipping the usual checks. */
  override?: boolean;
}

/** A day a colleague at the same store already has off, so a normal request can't take it. */
/** A day a normal request can't use: a colleague at the same store has it, or the area is full that day. */
export interface TakenDay {
  date: string;
  /** First name of the colleague; null when the day is full. */
  takenBy: string | null;
  status: DayOffStatus | null;
  /** Enough people in the area are already off that the stores can't spare anyone else. */
  full: boolean;
}

export interface DayOffFilter {
  areaId?: number | null;
  employeeId?: number | null;
  status?: DayOffStatus | null;
  from?: string | null;
  to?: string | null;
}

export interface DayOffPageFilter extends DayOffFilter, PageParams {
  /** Employee name or code. */
  q?: string | null;
  /** true: only days reserved by the system; false: only days people asked for. */
  reserved?: boolean | null;
  /** true: only regular days off; false: leave them out. */
  regular?: boolean | null;
  /** true: only emergency requests; false: leave them out. */
  emergency?: boolean | null;
}

export interface DayCell {
  entryId: number;
  date: string;
  type: DayType;
  storeId: number | null;
  storeName: string | null;
  storeLabel: string | null;
  storeColor: string | null;
  /** Sent away from the home store automatically to cover another store's minimum. */
  autoAssigned: boolean;
  manuallyEdited: boolean;
  /** The store's hours that day (the shift); null without a store. */
  opensAt: string | null;
  closesAt: string | null;
  /** The assigned store is closed that day. */
  storeClosed: boolean;
  /** A pending day-off request for this day (managers only). */
  request: WeekRequest | null;
  /** On an approved day off: the request it comes from, so managers can revoke it from the schedule. */
  approvedRequestId?: number | null;
  /** On an approved day off, where it came from. Managers and admins only: employees just see "Day off". */
  offSource?: OffSource | null;
  /** "Schedule by System": what the system had here before a manager or admin changed it. */
  systemLabel?: string | null;
  /** Operations people: the store they are visiting on this work day; null otherwise. */
  visitStoreId?: number | null;
  visitStoreName?: string | null;
  visitStoreColor?: string | null;
  /** Away that day covering a store in another area ("Hollywood · Los Angeles"); null otherwise. */
  lentTo?: string | null;
  /**
   * Changed after the week was first published: what the day was then ("Oceanside 10am–8pm", "Off"). Null when
   * unchanged. Everyone sees it, so nobody misses a change made mid-week.
   */
  changedFrom?: string | null;
  /** Operations people: every store they go to on this work day, in order (any number, any area). */
  visits?: OpsStop[];
  /** Operations people's task list that day, for the people who make the schedule: done, out of how many. */
  tasksDone?: number | null;
  tasksTotal?: number | null;
}

/** A store on an Operations person's day. */
export interface OpsStop {
  storeId: number;
  storeName: string;
  storeColor: string | null;
  areaId: number;
  areaName: string;
}

/** Where a task stands, as the person doing it reports: not reported, started, finished, or could not be finished. */
export type OpsTaskStatus = 'TODO' | 'IN_PROGRESS' | 'DONE' | 'NOT_DONE';

export const OPS_STATUS_LABEL: Record<OpsTaskStatus, string> = { TODO: 'To do', IN_PROGRESS: 'In progress', DONE: 'Done', NOT_DONE: 'Not done' };
export const OPS_STATUS_ICON: Record<OpsTaskStatus, string> = {
  TODO: 'bi-circle',
  IN_PROGRESS: 'bi-hourglass-split',
  DONE: 'bi-check-circle-fill',
  NOT_DONE: 'bi-x-circle-fill',
};

/** One person's week on the Operations board (seven days, Monday first). */
export interface OpsBoardRow {
  employeeId: number;
  name: string;
  role: Role;
  /** Their home area (its stores come first when picking); null without one. */
  areaId: number | null;
  areaName: string | null;
  days: OpsDay[];
}

/** The Operations board: every Operations person the viewer makes the schedule of, for one week. */
export interface OpsBoard {
  weekStart: string;
  dates: string[];
  rows: OpsBoardRow[];
}

/** One line of an Operations person's task list for a day, with what they reported on it. */
export interface OpsTask {
  id: number;
  title: string;
  /** The store it is for; null = not tied to a store. */
  storeId: number | null;
  storeName: string | null;
  storeColor: string | null;
  status: OpsTaskStatus;
  note: string | null;
  statusAt: string | null;
  statusBy: string | null;
}

/** One day of an Operations person: the stores they go to and their task list. */
export interface OpsDay {
  employeeId: number;
  employeeName: string;
  date: string;
  /** Whether they work that day on their week's schedule; null when the week isn't made yet. */
  working: boolean | null;
  stores: OpsStop[];
  tasks: OpsTask[];
}

/** A line of the list as the schedule maker saves it: with an id an existing task, without a new one. */
export interface OpsTaskInput {
  id: number | null;
  title: string;
  storeId: number | null;
}

/** The day as the schedule maker wants it; tasks null leaves the list alone. */
export interface OpsDayRequest {
  storeIds: number[];
  tasks: OpsTaskInput[] | null;
}

/** "Oceanside +2": the stores of an Operations day in a few characters ('' when there are none). */
export function visitsLabel(cell: { visits?: OpsStop[]; visitStoreName?: string | null }): string {
  const names = cell.visits?.length ? cell.visits.map((v) => v.storeName) : cell.visitStoreName ? [cell.visitStoreName] : [];
  return names.length > 1 ? `${names[0]} +${names.length - 1}` : (names[0] ?? '');
}

/** Every store of an Operations day by name. */
export function visitNames(cell: { visits?: OpsStop[]; visitStoreName?: string | null }): string[] {
  return cell.visits?.length ? cell.visits.map((v) => v.storeName) : cell.visitStoreName ? [cell.visitStoreName] : [];
}

export type OffSource = 'REQUESTED' | 'REGULAR' | 'RESERVED' | 'EMERGENCY' | 'MANAGER';

/** Label, icon and tooltip for each kind of day off on the schedule (and in the PDF). */
export const OFF_SOURCES: Record<OffSource, { label: string; icon: string; title: string }> = {
  REQUESTED: { label: 'Requested', icon: 'bi-hand-index-thumb', title: 'Day off they asked for' },
  REGULAR: { label: 'Regular', icon: 'bi-arrow-repeat', title: 'Their regular day off (same day every week)' },
  RESERVED: { label: 'By system', icon: 'bi-cpu', title: 'Day off assigned by the system: they didn\'t ask for a day' },
  EMERGENCY: { label: 'Emergency', icon: 'bi-exclamation-octagon-fill', title: 'Emergency day off, approved by a manager' },
  MANAGER: { label: 'By manager', icon: 'bi-person-check-fill', title: 'Day off given by a manager' },
};

/** A day-off request waiting for a decision, shown on the week's schedule. */
export interface WeekRequest {
  id: number;
  employeeId: number;
  employeeName: string;
  date: string;
  emergency: boolean;
  reason: string | null;
  /** The signed-in user may approve it (managers can't decide their own). */
  canReview: boolean;
  /** Reserved by the system rather than asked for; approved like any request. */
  reserved?: boolean;
  /** Reserved because it is one of their regular days off. */
  regular?: boolean;
}

/** Result of approving several requests at once. */
export interface ApproveManyResult {
  approved: DayOffRequest[];
  skipped: { id: number; employeeName: string; date: string; reason: string }[];
}

export interface StoreRef {
  id: number;
  name: string;
  code: string | null;
  label: string;
  minStaffPerDay: number;
  /** Seven entries, Monday first. */
  hours: DayHours[];
  color: string;
  address: string | null;
  /** The sub area the store is in (managers and admins only); null = none. */
  subAreaId?: number | null;
}

/** Head count per store per day; storeId null means work days with no store assigned. */
export interface StoreCoverage {
  storeId: number | null;
  storeName: string;
  label: string;
  minStaffPerDay: number;
  dailyHeadCount: number[];
  /** The store's hours on each date of the week. */
  dailyHours: DayHours[];
  /** Null for the "no store assigned" row. */
  color: string | null;
}

/** A store with fewer people than its minimum on a day. */
export interface CoverageGap {
  storeId: number;
  storeName: string;
  date: string;
  scheduled: number;
  required: number;
}

export interface EmployeeRow {
  employeeId: number;
  employeeCode: string;
  employeeName: string;
  role: Role;
  homeStoreId: number | null;
  homeStoreName: string | null;
  /** Primary or secondary at the home store; floater without one. */
  storeRole: StoreRole;
  expectedWorkDays: number;
  scheduledWorkDays: number;
  days: DayCell[];
  /** Stores they may float to (empty = any store in the area). */
  floatStoreIds?: number[];
  /** In training (shown as "Trainee", listed last). */
  trainee?: boolean;
  /** Their sub area inside the area (managers and admins only); null = none (floats across the area). */
  subAreaId?: number | null;
  /** On the schedule without a store (Operations, or a manager acting as Operations): just Work or Off. */
  storeless?: boolean;
  /** A universal floater: can be brought to any area's stores for a day. */
  universalFloater?: boolean;
  /** Their phone, to find someone by it (managers and admins only). */
  phone?: string | null;
}

export interface Schedule {
  id: number;
  areaId: number;
  areaName: string;
  weekStart: string;
  weekEnd: string;
  status: ScheduleStatus;
  publishedAt: string | null;
  updatedAt: string;
  /** Last "Save draft" checkpoint, or null if the draft was never saved. */
  draftSavedAt: string | null;
  /** The draft changed after its last save (always true before the first save). */
  changedSinceSave: boolean;
  dates: string[];
  dailyHeadCount: number[];
  pendingDayOffRequests: number;
  stores: StoreRef[];
  storeCoverage: StoreCoverage[];
  coverageGaps: CoverageGap[];
  rows: EmployeeRow[];
  /** Pending day-off requests this week, by day (managers only). */
  requests: WeekRequest[];
  /** The main schedule, or a draft built by hand. */
  kind?: ScheduleKind;
  /** Days still blank (drafts built by hand). */
  blankDays?: number;
  /** The area's sub areas, A to Z (managers and admins only); empty when the area isn't split. */
  subAreas?: SubAreaRef[];
  /** Operations and Trainers from other areas visiting one of this area's stores this week. */
  visitors?: ScheduleVisitor[];
  /** People brought in from other areas to cover a store here for a day (they count at that store). */
  borrowed?: BorrowedShift[];
  /** The rest of the week of the people in `borrowed`: where they work, or that they are off, when they aren't here. */
  guestDays?: GuestDay[];
}

/** One day of someone brought in from another area, away from this area. `storeName` is null for work with no store. */
export interface GuestDay {
  employeeId: number;
  date: string;
  off: boolean;
  storeName: string | null;
  areaName: string | null;
  storeColor: string | null;
}

export interface BorrowedShift {
  id: number;
  employeeId: number;
  employeeName: string;
  homeAreaName: string | null;
  date: string;
  storeId: number;
  storeName: string;
  storeColor: string | null;
  /** Brought in after the week was published (shown as a change). */
  addedAfterPublish?: boolean;
  /** Their role: a Market Manager brought in still leads the PDF and day image here, in their own color. */
  role?: Role;
}

/** Someone in another area who could be brought in on a day; `day` is what their own schedule has (null = not made). */
export interface BorrowCandidate {
  employeeId: number;
  employeeName: string;
  areaName: string;
  homeStoreName: string | null;
  day: 'WORK' | 'OFF' | null;
  alreadyBorrowed: boolean;
  /** A universal floater: any manager of the area can bring them in. */
  universalFloater?: boolean;
  /** NTID and phone, to find them by either. */
  employeeCode?: string | null;
  phone?: string | null;
  /** Free to come that day: not off, not covering elsewhere. */
  available?: boolean;
}

export interface ScheduleVisitor {
  employeeId: number;
  employeeName: string;
  role: Role;
  homeAreaName: string;
  date: string;
  storeId: number;
  storeName: string;
  storeColor: string | null;
}

/** A store someone can be sent to visit, in any area. */
export interface VisitStore {
  id: number;
  name: string;
  areaId: number;
  areaName: string;
  color: string | null;
}

/** Operations and Trainers: on the schedule as Work or Off, and can visit any store in any area. */
export function isRoamingRole(role: string | null | undefined): boolean {
  return role === 'OPERATIONS' || role === 'TRAINER';
}

/** Managers of either kind (one area, or a Market Manager of several). */
export function isManagerRole(role: string | null | undefined): boolean {
  return role === 'MANAGER' || role === 'MARKET_MANAGER';
}

export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: 'Admin',
  MANAGER: 'Manager',
  MARKET_MANAGER: 'Market Manager',
  AREA_MANAGER: 'Area Manager',
  EMPLOYEE: 'Employee',
  OPERATIONS: 'Operations',
  TRAINER: 'Trainer',
  BACK_OFFICE: 'Back office',
};

export const DAY_TYPE_LABELS: Record<DayType, string> = {
  WORK: 'Work',
  OFF: 'Off',
  /** An approved day-off request: shown as Off with a check mark, and locked. */
  REQUESTED_OFF: 'Off (approved)',
  UNSET: 'Empty',
};

// ---- WhatsApp messages ---------------------------------------------------------------------------------

export type NotificationKind = 'WEEK_PUBLISHED' | 'WEEK_CHANGED' | 'DAY_OFF_DECISION' | 'ANNOUNCEMENT' | 'SMS_OPT_IN' | 'BIRTHDAY_REMINDER' | 'ACCOUNT_SETUP';
export type NotificationStatus = 'QUEUED' | 'SENT' | 'FAILED' | 'NOT_SENT';
export type NotificationChannel = 'EMAIL' | 'WHATSAPP' | 'SMS';

export const NOTIFICATION_KIND_LABELS: Record<NotificationKind, string> = {
  WEEK_PUBLISHED: 'Week published',
  WEEK_CHANGED: 'Schedule changed',
  DAY_OFF_DECISION: 'Day-off decision',
  ANNOUNCEMENT: 'Announcement',
  SMS_OPT_IN: 'Text sign-up',
  BIRTHDAY_REMINDER: 'Birthday reminder',
  ACCOUNT_SETUP: 'Set-password link',
};

export const NOTIFICATION_STATUS_LABELS: Record<NotificationStatus, string> = {
  QUEUED: 'Sending…',
  SENT: 'Sent',
  FAILED: 'Failed',
  NOT_SENT: 'Not sent',
};

export interface NotificationItem {
  id: number;
  employeeId: number | null;
  employeeName: string | null;
  channel: NotificationChannel;
  phone: string | null;
  email: string | null;
  subject: string | null;
  kind: NotificationKind;
  status: NotificationStatus;
  preview: string;
  error: string | null;
  attempts: number;
  createdAt: string;
  sentAt: string | null;
}

export interface WhatsAppStatus {
  connected: boolean;
  apiVersion: string;
  language: string;
  appUrlSet: boolean;
  templates: { kind: NotificationKind; name: string; body: string }[];
  queued: number;
  failed: number;
  notSent: number;
  withoutPhone: number;
  notAgreed: number;
  emailConnected: boolean;
  emailFrom: string;
  emailOff: number;
  /** Text messages (Twilio): connected, the sender, and people with a phone who haven't agreed yet. */
  smsConnected: boolean;
  smsFrom: string;
  smsNotAgreed: number;
  /** WhatsApp through Meta or Twilio, and the Twilio Sandbox number and join phrase, if used. */
  whatsappProvider: 'meta' | 'twilio';
  sandboxNumber: string | null;
  sandboxJoin: string | null;
  /** Twilio: the number WhatsApp comes from, and whether all four approved templates are set. */
  whatsappFrom: string | null;
  whatsappTemplatesReady: boolean;
}

/** Which update channels are on, for everyone signed in (shown in the account menu). */
export interface MessagingInfo {
  whatsappConnected: boolean;
  whatsappProvider: 'meta' | 'twilio';
  /** The Twilio WhatsApp Sandbox number to message first, e.g. +14155238886. */
  sandboxNumber: string | null;
  /** What to send it, e.g. "join happy-tiger". */
  sandboxJoin: string | null;
  smsConnected: boolean;
}

// ---- Time clock ----------------------------------------------------------------------------------------

/** One person on the day's time-clock sheet (times 'HH:mm[:ss]'). */
export interface TimeClockRow {
  employeeId: number;
  name: string;
  employeeCode: string;
  areaName: string | null;
  storeId: number | null;
  storeName: string | null;
  storeColor: string | null;
  /** On the published schedule to work that day. */
  scheduled: boolean;
  opensAt: string | null;
  entryId: number | null;
  clockIn: string | null;
  clockOut: string | null;
  clockedInBy: string | null;
  clockedOutBy: string | null;
  note: string | null;
  minutesLate: number;
  /** Scheduled, the store is open past the grace period, and nobody clocked them in. */
  missing: boolean;
  hoursWorked: number | null;
  /** MANAGER, MARKET_MANAGER or EMPLOYEE. */
  role: string | null;
  trainee: boolean;
  areaId: number | null;
  homeStoreId: number | null;
  /** Why their day was changed that day: "Sick", "Covering for Ana Lopez"... */
  dayNote: string | null;
  /** Their day changed and the team hasn't been sent the change yet. */
  changed: boolean;
  /** What being late cost (kept from clock-in); null when nothing was charged. */
  penalty: number | null;
  /** An admin excused the penalty: on record, not counted. */
  penaltyWaived: boolean;
  penaltyNote: string | null;
  /** The camera team's record of the day (a penalty is excused by this id); null when they entered nothing. */
  cameraEntryId: number | null;
  /** When the camera showed them coming in: kept apart from clockIn (their own, by NTID). The penalty comes from it. */
  cameraIn: string | null;
  cameraOut: string | null;
  /** Minutes late by the camera time. */
  cameraLate: number;
  /** Their uniform on camera: right (true), something missing (false); null until looked at. */
  uniformOk: boolean | null;
  /** What was missing: "SHIRT", "JACKET", "PANT", "SHOES", "NAME_TAG". */
  uniformMissing: string[];
}

/** The company's late penalty rule, set by an admin. */
export interface PenaltyRule {
  /** Off: lateness is shown, nothing is charged. */
  enabled: boolean;
  ratePerMinute: number;
  /** Minutes after opening that still count as on time. */
  graceMinutes: number;
  /** The most one day can cost; null = no limit. */
  maxPerDay: number | null;
  managersExempt: boolean;
  traineesExempt: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
}

/** One day someone was late. */
export interface LateDay {
  date: string;
  storeName: string | null;
  opensAt: string | null;
  clockIn: string;
  minutesLate: number;
  penalty: number | null;
  waived: boolean;
  note: string | null;
  /** The clock-in, to excuse its penalty (admins). */
  entryId: number;
}

/** One person's late days and penalties in a month ("2026-12"), for their profile. */
export interface Lateness {
  employeeId: number;
  name: string;
  month: string;
  lateDays: number;
  minutes: number;
  /** What the month cost, without the excused days. */
  total: number;
  days: LateDay[];
  rule: PenaltyRule;
}

/** One line of the month's timing statistics: a person, an area, a store or a weekday. */
export interface StatGroup {
  id: number;
  name: string;
  /** A second label: the person's NTID, the store's area. */
  sub: string | null;
  /** Days clocked in; of those, `late` days late. */
  clockIns: number;
  late: number;
  minutes: number;
  /** Penalties charged, without the excused ones. */
  total: number;
}

/** The month's timing: the totals, then by area, store, weekday (Monday first, always seven) and person. */
export interface TimeStats {
  month: string;
  clockIns: number;
  late: number;
  minutes: number;
  total: number;
  waived: number;
  areas: StatGroup[];
  stores: StatGroup[];
  weekdays: StatGroup[];
  people: StatGroup[];
}

/** One person's line in the month's penalties. */
export interface PenaltyTotal {
  employeeId: number;
  name: string;
  employeeCode: string;
  areaName: string | null;
  lateDays: number;
  minutes: number;
  total: number;
  waived: number;
}

/** A store on the Time Clock day: hours and how many work there against its minimum. */
export interface TimeClockStore {
  id: number;
  name: string;
  color: string | null;
  areaId: number | null;
  areaName: string | null;
  address: string | null;
  open: boolean;
  opensAt: string | null;
  closesAt: string | null;
  working: number;
  minimum: number;
}

export type OutReason = 'SICK' | 'EMERGENCY' | 'NO_SHOW' | 'OTHER';

/** What uploading the stores' time clock sheet did for a day. People who aren't on the sheet stay empty. */
export interface TimeSheetImport {
  date: string;
  /** People on the sheet with a clock-in that day. */
  onSheet: number;
  /** Of those, clocked in from the sheet. */
  imported: number;
  /** Of those, already clocked in (by hand or an earlier upload): left as they were. */
  alreadyIn: number;
  /** Lines on the sheet for another day: skipped. */
  otherDays: number;
  /** NTIDs on the sheet that nobody in the app has. */
  unknown: string[];
  /** On the sheet but not clocked in here (not active, or not store staff): "NTID Name". */
  notStaff: string[];
}

/**
 * A store's log for one day (Time Clock › Camera): what back office saw on its cameras. Times are "09:54:00";
 * every log field is empty until it is filled. Who came in and each person's uniform are per person (TimeClockRow).
 */
export interface StoreLogView {
  storeId: number;
  storeName: string;
  storeColor: string | null;
  areaId: number | null;
  areaName: string | null;
  /** Open that day (not closed for a holiday). */
  open: boolean;
  opensAt: string | null;
  closesAt: string | null;
  date: string;
  cleaningAt: string | null;
  cleaningNotDone: boolean;
  /** What the cleaning was: "SWEEP", "MOP", "DUST", "TRASH", "DEEP_CLEAN". */
  cleaningTypes: string[];
  /** Who did the cleaning. */
  cleaningById: number | null;
  cleaningByName: string | null;
  inventoryAt: string | null;
  inventoryNotDone: boolean;
  depositAt: string | null;
  depositNotDone: boolean;
  /** Who made the deposit. */
  depositById: number | null;
  depositByName: string | null;
  cameraOffline: boolean;
  note: string | null;
  /** How many of the three checks are filled (cleaning, inventory, deposit). */
  done: number;
  updatedBy: string | null;
  updatedAt: string | null;
}

/** A store's log as it is saved (times as "09:54"). */
export type StoreLogRequest = Pick<StoreLogView, 'cleaningAt' | 'cleaningNotDone' | 'cleaningTypes' | 'cleaningById' | 'inventoryAt' | 'inventoryNotDone'
  | 'depositAt' | 'depositNotDone' | 'depositById' | 'cameraOffline' | 'note'>;

/** Someone who can be put to work at a store on a day: store staff of every area that is on. */
export interface BringCandidate {
  employeeId: number;
  name: string;
  employeeCode: string;
  areaId: number;
  areaName: string;
  /** They belong to the store's own area (the others are brought in for the day). */
  sameArea: boolean;
  /** They work that day; `where` is the store (their own, or the one they cover). */
  working: boolean;
  where: string | null;
  /** Already brought into another area that day, so they can't be taken. */
  away: boolean;
  universalFloater: boolean;
}

/** One person written on the camera team's sheet for the day, with who it most likely is. */
export interface CameraLine {
  id: number;
  /** The store as the sheet writes it ("Rosmeade"). */
  storeText: string;
  storeId: number | null;
  /** The store it is in the app; null when it couldn't be told. */
  storeName: string | null;
  /** The name as the sheet writes it. */
  nameText: string;
  /** When they were seen ("09:54:00"); null when the sheet gives none. */
  time: string | null;
  /** One time written for several people. */
  sharedTime: boolean;
  /** Who it is, when only one person fits. */
  employeeId: number | null;
  /** Everyone it could be, the best first. */
  candidates: number[];
}

/** Someone a camera line can be: the area's store staff and whoever is scheduled there that day. */
export interface CameraPerson {
  employeeId: number;
  name: string;
  employeeCode: string;
  /** Where they are scheduled that day; null when they aren't. */
  storeName: string | null;
  scheduled: boolean;
  /** Already clocked in that day at this time; null when not yet. */
  clockIn: string | null;
  clockedInBy: string | null;
}

/** The camera sheet's lines for one day in one area, matched to people; nothing is saved until confirmed. */
export interface CameraPreview {
  date: string;
  areaId: number;
  areaName: string | null;
  /** Store rows on the sheet for that day (0: the day isn't on the sheet). */
  storeRows: number;
  lines: CameraLine[];
  people: CameraPerson[];
}

export interface TimeClockDay {
  date: string;
  today: boolean;
  scheduled: number;
  clockedIn: number;
  missing: number;
  late: number;
  /** Back office and admins clock people in; managers look. */
  canEdit: boolean;
  graceMinutes: number;
  rows: TimeClockRow[];
  others: TimeClockRow[];
  /** Back office, managers and admins can change who works that day. */
  canChange: boolean;
  /** Today or later, on a published schedule. */
  changeable: boolean;
  /** People whose day changed and who haven't been told yet. */
  pendingChanges: number;
  /** Taken off the day (sick, no show...). */
  out: TimeClockRow[];
  stores: TimeClockStore[];
  /** The late penalty rule in force. */
  penaltyRule: PenaltyRule;
  /** Admins set the rule and excuse a penalty. */
  canSetPenalty: boolean;
  /** The day's penalties in view, without the excused ones. */
  totalPenalty: number;
}

/** A date stores are closed (a holiday), with the stores closed that day. */
export interface StoreClosure {
  date: string;
  label: string | null;
  /** Every active store in the area is closed. */
  wholeArea: boolean;
  stores: { id: number; name: string; color: string }[];
}

export type ChangeRequestStatus = 'OPEN' | 'DONE' | 'DECLINED';

/** An Area Manager (view only) asking the area's manager / Market Manager to change something on a week's schedule. */
export interface ChangeRequest {
  id: number;
  areaId: number;
  areaName: string;
  /** The sub area the asker looks after; null = the whole area. */
  subAreaName: string | null;
  requestedById: number;
  requestedByName: string;
  /** Monday of the week, 'yyyy-MM-dd'. */
  weekStart: string;
  /** The day it's about, or null for the week in general. */
  workDate: string | null;
  message: string;
  status: ChangeRequestStatus;
  reply: string | null;
  decidedBy: string | null;
  createdAt: string;
  decidedAt: string | null;
  canDecide: boolean;
  canCancel: boolean;
  /** A draft's proposed days; empty for a request in words only. */
  items?: ChangeRequestItem[];
}

export interface ChangeRequestItem {
  employeeId: number;
  employeeName: string;
  date: string;
  /** What the schedule had when it was sent, e.g. "Off" or a store's name. */
  fromLabel: string | null;
  toLabel: string;
}
