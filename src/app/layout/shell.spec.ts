import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { Router, provideRouter } from '@angular/router';
import { Role } from '../core/models';
import { storeTestSession } from '../core/test-session';
import { Shell } from './shell';

async function renderAs(role: Role) {
  localStorage.clear();
  storeTestSession(role);
  await TestBed.configureTestingModule({
    imports: [Shell],
    providers: [provideRouter([]), provideHttpClient()],
  }).compileComponents();
  const fixture = TestBed.createComponent(Shell);
  await fixture.whenStable();
  const el = fixture.nativeElement as HTMLElement;
  const labels = Array.from(el.querySelectorAll('.sidebar-link .link-label')).map((n) => n.textContent?.trim());
  return { fixture, el, labels };
}

describe('Shell', () => {
  afterEach(() => localStorage.clear());

  it('shows the AllianceTel brand and the scheduling menu to admins', async () => {
    const { el, labels } = await renderAs('ADMIN');
    expect(el.querySelector('.brand-text')?.textContent).toContain('AllianceTel');
    expect(labels).toEqual(['Dashboard', 'Weekly Schedule', 'Change Requests', 'Day-off Requests', 'Employees', 'Messages', 'Time Clock', 'Operations', 'Payroll', 'Areas', 'Stores']);
  });

  it('shows managers their team but not areas or the time clock', async () => {
    const { labels } = await renderAs('MANAGER');
    expect(labels).toEqual(['Dashboard', 'Weekly Schedule', 'Change Requests', 'Day-off Requests', 'My Team', 'Messages', 'Operations', 'Payroll', 'My Pay', 'Stores']);
  });

  it('shows employees only their own pages', async () => {
    const { labels } = await renderAs('EMPLOYEE');
    expect(labels).toEqual(['My Schedule', 'My Days Off', 'My Pay', 'Stores']);
  });

  it('shows Area Managers the schedule, their change requests and their own days off', async () => {
    const { labels } = await renderAs('AREA_MANAGER');
    expect(labels).toEqual(['Weekly Schedule', 'Change Requests', 'My Days Off', 'My Pay', 'Stores']);
  });

  it('switching area drops the old area from the address, so the page opens on the new one', async () => {
    localStorage.clear();
    storeTestSession('MARKET_MANAGER', {
      managedAreas: [{ id: 2, name: 'San Diego' }, { id: 5, name: 'Los Angeles' }],
    });
    await TestBed.configureTestingModule({
      imports: [Shell],
      providers: [provideRouter([{ path: 'schedules', children: [] }]), provideHttpClient()],
    }).compileComponents();
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/schedules?area=2&week=2026-12-14');
    const fixture = TestBed.createComponent(Shell);
    await fixture.whenStable();
    fixture.detectChanges();
    const select = (fixture.nativeElement as HTMLElement).querySelector('.area-switch select') as HTMLSelectElement;
    select.value = '5';
    select.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    await new Promise((r) => setTimeout(r));
    expect(router.url).toBe('/schedules?week=2026-12-14');
    expect(localStorage.getItem('alliancetel.area')).toBe('5');
  });

  it('shows back office only the Time Clock', async () => {
    const { labels } = await renderAs('BACK_OFFICE');
    expect(labels).toEqual(['Time Clock']);
  });

  it('shows the signed-in user and their area in the top bar', async () => {
    const { el } = await renderAs('MANAGER');
    expect(el.querySelector('.user-menu-toggle')?.textContent).toContain('Sam Rivera');
    expect(el.querySelector('.user-menu-toggle')?.textContent).toContain('Manager · San Diego');
    expect(el.querySelector('.avatar')?.textContent?.trim()).toBe('SR');
  });

  it('does not show the message toggles to managers either: only an admin decides', async () => {
    const { fixture, el } = await renderAs('MANAGER');
    (el.querySelector('.user-menu-toggle') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector('#emailOptIn')).toBeNull();
    expect(el.querySelector('#waOptIn')).toBeNull();
    expect(el.querySelector('#smsOptIn')).toBeNull();
  });

  it('does not show the message toggles to employees', async () => {
    const { fixture, el } = await renderAs('EMPLOYEE');
    (el.querySelector('.user-menu-toggle') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector('#emailOptIn')).toBeNull();
    expect(el.querySelector('#waOptIn')).toBeNull();
    expect(el.querySelector('#smsOptIn')).toBeNull();
    expect(el.querySelector('a[routerLink="/profile"], a[href="/profile"]')).not.toBeNull();
  });

  it('collapses the sidebar on desktop when the menu button is clicked', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1400 });
    const { fixture, el } = await renderAs('ADMIN');
    const shell = el.querySelector('.app-shell')!;
    const before = shell.classList.contains('sidebar-collapsed');
    (el.querySelector('.topbar-toggle') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(shell.classList.contains('sidebar-collapsed')).toBe(!before);
  });
});
