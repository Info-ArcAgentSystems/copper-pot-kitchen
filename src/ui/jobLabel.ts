/**
 * HOW A JOB IS NAMED wherever a line has to say which job it is about:
 * "Fri 20 Nov · B.B.Q · Aoife".
 *
 * A problem listed without its job ("no service time recorded", twice) is a
 * problem he cannot act on — he has to open every job to find it. Every list
 * that reports something per job leads with this.
 *
 * Missing parts are left out or said plainly, never guessed: no date reads
 * "No date", no service type reads "Job", no customer is simply omitted.
 *
 * Pure. Dates are read as calendar days (UTC), so a job never shifts a day with
 * the time zone of the phone reading it.
 */

import type { Customer, Job } from '../engine/types';

/** "Fri 20 Nov" from "2026-11-20"; null for a missing or unreadable date. */
export function readableDate(iso: string | null | undefined): string | null {
  if (iso === null || iso === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  // Built from parts: locales disagree on the comma ("Fri, 20 Nov"), and the
  // label should read the same on every phone.
  const part = (o: Intl.DateTimeFormatOptions): string =>
    d.toLocaleDateString('en-IE', { ...o, timeZone: 'UTC' });
  return `${part({ weekday: 'short' })} ${d.getUTCDate()} ${part({ month: 'short' })}`;
}

export function jobLabel(
  job: Pick<Job, 'serviceDate' | 'serviceType' | 'customerId'>,
  customers: readonly Pick<Customer, 'id' | 'name'>[],
): string {
  const when = readableDate(job.serviceDate) ?? 'No date';
  const what = job.serviceType ?? 'Job';
  const who =
    job.customerId === null ? null : (customers.find((c) => c.id === job.customerId)?.name ?? null);
  return [when, what, who].filter((p): p is string => p !== null && p !== '').join(' · ');
}
