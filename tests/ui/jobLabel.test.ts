import { describe, expect, it } from 'vitest';
import { jobLabel, readableDate } from '../../src/ui/jobLabel';
import type { CustomerId, IsoDate } from '../../src/engine/types';

const aoife = { id: 'c1' as CustomerId, name: 'Aoife' };

describe('readableDate', () => {
  it('reads an ISO day as he would say it', () => {
    expect(readableDate('2026-11-20')).toBe('Fri 20 Nov');
  });
  it('returns null — not a guess — for a missing or broken date', () => {
    expect(readableDate(null)).toBeNull();
    expect(readableDate('20/11/2026')).toBeNull();
  });
});

describe('jobLabel', () => {
  it('names a job by day, service and customer', () => {
    expect(
      jobLabel(
        { serviceDate: '2026-11-20' as IsoDate, serviceType: 'B.B.Q', customerId: aoife.id },
        [aoife],
      ),
    ).toBe('Fri 20 Nov · B.B.Q · Aoife');
  });
  it('says what is missing plainly and invents nothing', () => {
    expect(jobLabel({ serviceDate: null, serviceType: null, customerId: null }, [])).toBe(
      'No date · Job',
    );
    expect(
      jobLabel(
        {
          serviceDate: '2026-11-22' as IsoDate,
          serviceType: 'Breakfast',
          customerId: 'gone' as CustomerId,
        },
        [aoife],
      ),
    ).toBe('Sun 22 Nov · Breakfast');
  });
});
