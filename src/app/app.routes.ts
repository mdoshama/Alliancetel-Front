import { inject } from '@angular/core';
import { Routes } from '@angular/router';
import { authGuard, guestGuard, roleGuard, signedInGuard } from './core/auth.guards';
import { AuthService } from './core/auth.service';
import { Shell } from './layout/shell';

export const routes: Routes = [
  {
    path: 'login',
    title: 'Sign in · AllianceTel',
    canActivate: [guestGuard],
    loadComponent: () => import('./features/auth/login-page').then((m) => m.LoginPage),
  },
  {
    // Opened from the welcome / reset email or text: anyone with a valid link, signed in or not.
    path: 'set-password',
    title: 'Set your password · AllianceTel',
    loadComponent: () => import('./features/auth/set-password-page').then((m) => m.SetPasswordPage),
  },
  {
    path: 'change-password',
    title: 'Change password · AllianceTel',
    canActivate: [signedInGuard],
    loadComponent: () => import('./features/auth/change-password-page').then((m) => m.ChangePasswordPage),
  },
  {
    path: '',
    component: Shell,
    canActivate: [authGuard],
    canActivateChild: [roleGuard],
    children: [
      { path: '', pathMatch: 'full', redirectTo: () => inject(AuthService).homeUrl() },
      {
        path: 'dashboard',
        title: 'Dashboard · AllianceTel',
        data: { heading: 'Dashboard', roles: ['ADMIN', 'MANAGER'] },
        loadComponent: () => import('./features/dashboard/dashboard-page').then((m) => m.DashboardPage),
      },
      {
        // The page behind each dashboard card: working, off, emergencies, short, work-days.
        path: 'dashboard/:view',
        title: 'Dashboard · AllianceTel',
        data: { heading: 'Dashboard', roles: ['ADMIN', 'MANAGER'] },
        loadComponent: () => import('./features/dashboard/dashboard-detail-page').then((m) => m.DashboardDetailPage),
      },
      {
        path: 'schedules',
        title: 'Weekly Schedule · AllianceTel',
        data: { heading: 'Weekly Schedule', employeeHeading: 'My Schedule', roles: ['ADMIN', 'MANAGER', 'AREA_MANAGER', 'EMPLOYEE'] },
        loadComponent: () => import('./features/schedule/schedule-page').then((m) => m.SchedulePage),
      },
      {
        path: 'day-off-requests',
        title: 'Day-off Requests · AllianceTel',
        data: { heading: 'Day-off Requests', employeeHeading: 'My Days Off', roles: ['ADMIN', 'MANAGER', 'AREA_MANAGER', 'EMPLOYEE'] },
        loadComponent: () => import('./features/day-off/day-off-page').then((m) => m.DayOffPage),
      },
      {
        path: 'change-requests',
        title: 'Change Requests · AllianceTel',
        data: { heading: 'Change Requests', roles: ['ADMIN', 'MANAGER', 'AREA_MANAGER'] },
        loadComponent: () => import('./features/change-requests/change-requests-page').then((m) => m.ChangeRequestsPage),
      },
      {
        path: 'employees',
        title: 'Employees · AllianceTel',
        data: { heading: 'Employees', managerHeading: 'My Team', roles: ['ADMIN', 'MANAGER'] },
        loadComponent: () => import('./features/employees/employees-page').then((m) => m.EmployeesPage),
      },
      {
        path: 'areas',
        title: 'Areas · AllianceTel',
        data: { heading: 'Areas', roles: ['ADMIN', 'MARKET_MANAGER'] },
        loadComponent: () => import('./features/areas/areas-page').then((m) => m.AreasPage),
      },
      {
        path: 'messages',
        title: 'Messages · AllianceTel',
        data: { heading: 'Messages', roles: ['ADMIN', 'MANAGER'] },
        loadComponent: () => import('./features/messages/messages-page').then((m) => m.MessagesPage),
      },
      {
        path: 'time-clock',
        title: 'Time Clock · AllianceTel',
        data: { heading: 'Time Clock', roles: ['ADMIN', 'BACK_OFFICE'] },
        loadComponent: () => import('./features/time-clock/time-clock-page').then((m) => m.TimeClockPage),
      },
      {
        // HR: payroll (base pay, commission, penalties). Admins and managers; managers see the areas they manage.
        path: 'hr',
        title: 'Payroll · AllianceTel',
        data: { heading: 'Payroll', roles: ['ADMIN', 'MANAGER'] },
        loadComponent: () => import('./features/hr/hr-page').then((m) => m.HrPage),
      },
      {
        // How punctual people are: the charts behind Payroll's "Statistics" button.
        path: 'hr/statistics',
        title: 'Statistics · AllianceTel',
        data: { heading: 'Statistics', roles: ['ADMIN', 'MANAGER'] },
        loadComponent: () => import('./features/hr/hr-stats-page').then((m) => m.HrStatsPage),
      },
      {
        // Each person's own side of payroll: their late days, base pay and commission.
        path: 'my-pay',
        title: 'My Pay · AllianceTel',
        data: { heading: 'My Pay', roles: ['MANAGER', 'AREA_MANAGER', 'EMPLOYEE'] },
        loadComponent: () => import('./features/my-pay/my-pay-page').then((m) => m.MyPayPage),
      },
      {
        // The compliance and operations team's board, for the people who make their schedule.
        path: 'operations',
        title: 'Operations · AllianceTel',
        data: { heading: 'Operations', roles: ['ADMIN', 'MANAGER'] },
        loadComponent: () => import('./features/operations/operations-page').then((m) => m.OperationsPage),
      },
      {
        // An Operations person's own to-do list.
        path: 'my-tasks',
        title: 'My Tasks · AllianceTel',
        data: { heading: 'My Tasks', roles: ['OPERATIONS', 'TRAINER'] },
        loadComponent: () => import('./features/operations/my-tasks-page').then((m) => m.MyTasksPage),
      },
      {
        path: 'profile',
        title: 'My Profile · AllianceTel',
        data: { heading: 'My Profile' },
        loadComponent: () => import('./features/profile/profile-page').then((m) => m.ProfilePage),
      },
      {
        path: 'stores',
        title: 'Stores · AllianceTel',
        data: { heading: 'Stores', roles: ['ADMIN', 'MANAGER', 'AREA_MANAGER', 'EMPLOYEE'] },
        loadComponent: () => import('./features/stores/stores-page').then((m) => m.StoresPage),
      },
      {
        // Any other address: signed-in users see a "not found" page; signed-out users go to sign-in first.
        path: '**',
        title: 'Page not found · AllianceTel',
        data: { heading: 'Page not found' },
        loadComponent: () => import('./features/not-found/not-found-page').then((m) => m.NotFoundPage),
      },
    ],
  },
];
