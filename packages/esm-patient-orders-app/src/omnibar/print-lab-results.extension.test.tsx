import React from 'react';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import { useOpenmrsFetchAll } from '@openmrs/esm-framework';
import type { Order } from '@openmrs/esm-patient-common-lib';
import { mockPatient } from 'tools';
import { type OmnibarContext, type OmnibarReport } from '../omnibar-contract';
import PrintLabResultsOmnibarProvider, {
  completedLabDays,
  maxDayRows,
  readLabPrintRequest,
  testMatches,
} from './print-lab-results.extension';

const mockUsePatientOrders = vi.mocked(useOpenmrsFetchAll);

// A real i18next, which HTML-escapes interpolated values by default as the app's does; the shared
// react-i18next mock only substitutes them.
vi.mock('react-i18next', async () => {
  const { default: i18next } = await import('i18next');
  const i18n = i18next.createInstance();
  await i18n.init({ lng: 'en', resources: {} });
  const t = i18n.t.bind(i18n);
  return { useTranslation: () => ({ t, i18n }) };
});

const patientUuid = mockPatient.id;
const chartContext: OmnibarContext = { scope: 'patient', patientUuid, locale: 'en' };
const underPrint: OmnibarContext = { ...chartContext, command: { id: 'print' } };

function labOrder(
  uuid: string,
  test: string,
  dateActivated: string | undefined,
  overrides: Partial<Order> = {},
): Order {
  return {
    uuid,
    type: 'testorder',
    display: test,
    concept: { display: test },
    dateActivated,
    fulfillerStatus: 'COMPLETED',
    patient: { uuid: patientUuid },
    ...overrides,
  } as Order;
}

const haemoglobin = labOrder('hb', 'Haemoglobin', '2026-11-13T08:00:00.000+0000');
const alkPhos = labOrder('alp', 'Alkaline phosphatase', '2026-11-13T09:30:00.000+0000');
const inr = labOrder('inr', 'International normalized ratio', '2026-09-01T08:00:00.000+0000');
const pendingCbc = labOrder('cbc', 'Complete blood count', '2026-11-14T08:00:00.000+0000', { fulfillerStatus: null });
const aspirin = labOrder('asa', 'Aspirin', '2026-11-13T08:00:00.000+0000', { type: 'drugorder' });

function ordersReturn(data: Array<Order> | null, rest: object = {}) {
  return { data, isLoading: false, error: null, ...rest } as unknown as ReturnType<typeof useOpenmrsFetchAll<Order>>;
}

function reportFor(query: string, context: OmnibarContext = underPrint) {
  const report = vi.fn<(report: OmnibarReport) => void>();
  render(<PrintLabResultsOmnibarProvider query={query} context={context} report={report} />);
  return report.mock.calls.at(-1)[0];
}

const dialogFor = (orders: Array<Order>) => ({
  type: 'modal',
  modalName: 'print-lab-results-modal',
  modalProps: { orders, patientUuid },
});

describe('readLabPrintRequest', () => {
  it.each([
    ['', true, { namesLabs: false, testWords: [] }],
    ['lab results', true, { namesLabs: true, testWords: [] }],
    ['the labs', true, { namesLabs: true, testWords: [] }],
    ['lab haem', true, { namesLabs: true, testWords: ['haem'] }],
    ['visit summary', true, { namesLabs: false, testWords: ['visit', 'summary'] }],
    ['l', true, { namesLabs: false, testWords: ['l'] }],
    ['print lab results', false, { namesLabs: true, testWords: [] }],
    ['printout tests', false, { namesLabs: true, testWords: [] }],
    ['lab results', false, null],
    ['printer', false, null],
    ['latest lab results', true, { namesLabs: true, testWords: [], when: 'latest' }],
    ['last labs', true, { namesLabs: true, testWords: [], when: 'latest' }],
    ['most recent haem', true, { namesLabs: true, testWords: ['haem'], when: 'latest' }],
    ['recent labs', true, { namesLabs: true, testWords: [] }],
    ['lab results today', true, { namesLabs: true, testWords: [], when: 'today' }],
    ["today's results", true, { namesLabs: true, testWords: [], when: 'today' }],
  ])('reads %j (under /print: %s) as %j', (query, underPrintCommand, expected) => {
    expect(readLabPrintRequest(query, underPrintCommand)).toEqual(expected);
  });
});

describe('testMatches', () => {
  it('matches words that start a word of the test name, ignoring case and accents', () => {
    expect(testMatches(alkPhos, ['alk'])).toBe(true);
    expect(testMatches(alkPhos, ['PHOS'])).toBe(true);
    expect(testMatches(haemoglobin, ['hæm'])).toBe(false);
    expect(testMatches(labOrder('x', 'Hémoglobine', ''), ['hemo'])).toBe(true);
    expect(testMatches(alkPhos, ['visit'])).toBe(false);
    expect(testMatches(alkPhos, ['phosphatase', 'alk'])).toBe(true);
    expect(testMatches(alkPhos, ['kaline'])).toBe(false);
    expect(testMatches(labOrder('x', 'Na / K ratio', ''), ['na/k'])).toBe(true);
    expect(testMatches(alkPhos, [])).toBe(true);
  });
});

describe('testMatches in a script without spaces', () => {
  it('matches anywhere in the name, as /renew does for drug names', () => {
    const chinese = labOrder('zh', '血红蛋白', '');
    expect(testMatches(chinese, ['红蛋白'])).toBe(true);
    expect(testMatches(chinese, ['血糖'])).toBe(false);
    expect(testMatches(labOrder('th', 'ฮีโมโกลบิน', ''), ['โมโก'])).toBe(true);
  });
});

describe('completedLabDays', () => {
  it('keeps completed lab tests, grouped by the day they were ordered, newest day and test first', () => {
    expect(completedLabDays([inr, haemoglobin, pendingCbc, aspirin, alkPhos])).toEqual([
      { day: '2026-11-13', orders: [alkPhos, haemoglobin] },
      { day: '2026-09-01', orders: [inr] },
    ]);
    expect(completedLabDays(null)).toEqual([]);
  });

  it("groups by the day in the browser's time zone, not UTC", () => {
    const lateEvening = labOrder('late', 'Haemoglobin', '2026-11-12T22:30:00.000Z');
    const timeZone = process.env.TZ;
    process.env.TZ = 'Africa/Nairobi';
    try {
      expect(completedLabDays([lateEvening]).map(({ day }) => day)).toEqual(['2026-11-13']);
    } finally {
      process.env.TZ = timeZone;
    }
    expect(completedLabDays([lateEvening]).map(({ day }) => day)).toEqual(['2026-11-12']);
  });

  it('leaves out an order without a readable date rather than grouping it under "NaN"', () => {
    const undated = labOrder('undated', 'Haemoglobin', undefined);
    const garbled = labOrder('garbled', 'Haemoglobin', 'not a date');
    expect(completedLabDays([undated, garbled, inr])).toEqual([{ day: '2026-09-01', orders: [inr] }]);
  });
});

describe('PrintLabResultsOmnibarProvider', () => {
  beforeEach(() => {
    mockUsePatientOrders.mockReturnValue(ordersReturn([inr, haemoglobin, pendingCbc, aspirin, alkPhos]));
  });

  it("offers the latest day's results for /print alone, opening the Laboratory app's print dialog with them", () => {
    const report = reportFor('');

    expect(report.status).toBe('ready');
    expect(report.title).toBe('Lab results');
    expect(report.results).toEqual([
      {
        id: 'lab-results:2026-11-13',
        title: 'Print lab results',
        subtitle: expect.stringMatching(/^Ordered .+ · Alkaline phosphatase, Haemoglobin$/),
        target: dialogFor([alkPhos, haemoglobin]),
      },
    ]);
  });

  it('offers only the newest day for "latest lab results", rather than reading "latest" as a test name', () => {
    expect(reportFor('latest lab results').results.map((result) => result.target)).toEqual([
      dialogFor([alkPhos, haemoglobin]),
    ]);
    expect(reportFor('recent labs').results.map((result) => result.target)).toEqual([
      dialogFor([alkPhos, haemoglobin]),
      dialogFor([inr]),
    ]);
  });

  it('offers only today\'s results for "today", and says when there are none', () => {
    expect(reportFor('lab results today').results).toEqual([
      expect.objectContaining({ id: 'no-lab-results', title: 'No lab results from today to print' }),
    ]);

    const todays = labOrder('glu', 'Glucose', new Date().toISOString());
    mockUsePatientOrders.mockReturnValue(ordersReturn([inr, haemoglobin, todays]));
    expect(reportFor('lab results today').results.map((result) => result.target)).toEqual([dialogFor([todays])]);
  });

  it("leaves out orders that aren't the chart patient's, as the dialog prints the patient on the orders", () => {
    const someoneElses = labOrder('other', 'Glucose', '2026-11-14T08:00:00.000+0000', {
      patient: { uuid: 'another-patient' } as Order['patient'],
    });
    mockUsePatientOrders.mockReturnValue(ordersReturn([haemoglobin, someoneElses]));

    expect(reportFor('lab results').results.map((result) => result.target)).toEqual([dialogFor([haemoglobin])]);
  });

  it('fetches every page again when the bar opens again, so a result on a later page is not missed', () => {
    reportFor('');

    expect(mockUsePatientOrders.mock.lastCall[1]).toEqual({ swrInfiniteConfig: { revalidateAll: true } });
  });

  it("asks for all of this patient's orders, not only active ones", () => {
    reportFor('');

    const [url] = mockUsePatientOrders.mock.lastCall;
    expect(url).toContain(`/order?patient=${patientUuid}&`);
    expect(url).toContain('&status=any&');
    expect(url).toContain('&excludeDiscontinueOrders=true&');
  });

  it('lists each day with results when lab results are named', () => {
    expect(reportFor('lab results').results.map((result) => result.target)).toEqual([
      dialogFor([alkPhos, haemoglobin]),
      dialogFor([inr]),
    ]);
  });

  it(`lists at most ${maxDayRows} days, then says how many more are on the Results page`, () => {
    const many = Array.from({ length: maxDayRows + 2 }, (_, i) =>
      labOrder(`o${i}`, 'Haemoglobin', `2026-0${i + 1}-01T08:00:00.000+0000`),
    );
    mockUsePatientOrders.mockReturnValue(ordersReturn(many));

    const { results } = reportFor('labs');
    expect(results).toHaveLength(maxDayRows + 1);
    expect(results.at(-1)).toEqual({
      id: 'more-lab-results',
      title: '2 more on the Results page',
      subtitle: 'Open the Results page',
      target: { type: 'navigate', to: `\${openmrsSpaBase}/patient/${patientUuid}/chart/results` },
    });
    // "/print" alone offers the latest day only, with no "more" row
    expect(reportFor('').results.map((result) => result.id)).toEqual(['lab-results:2026-07-01']);
  });

  it('narrows the tests by name', () => {
    expect(reportFor('lab haem').results.map((result) => result.target)).toEqual([dialogFor([haemoglobin])]);
  });

  it('lists every day with a matching test when only a test is named', () => {
    const olderHaemoglobin = labOrder('hb-old', 'Haemoglobin', '2026-09-01T09:00:00.000+0000');
    mockUsePatientOrders.mockReturnValue(ordersReturn([haemoglobin, olderHaemoglobin, inr]));

    expect(reportFor('haem').results.map((result) => result.target)).toEqual([
      dialogFor([haemoglobin]),
      dialogFor([olderHaemoglobin]),
    ]);
  });

  it('names exactly three tests without "and more"', () => {
    mockUsePatientOrders.mockReturnValue(
      ordersReturn(['A', 'B', 'C'].map((name, i) => labOrder(name, `Test ${name}`, `2026-11-13T0${i}:00:00.000+0000`))),
    );

    expect(reportFor('').results[0].subtitle).toMatch(/ · Test C, Test B, Test A$/);
  });

  it('names three tests on a row, then says how many more', () => {
    mockUsePatientOrders.mockReturnValue(
      ordersReturn(
        ['A', 'B', 'C', 'D', 'E'].map((name, i) => labOrder(name, `Test ${name}`, `2026-11-13T0${i}:00:00.000+0000`)),
      ),
    );

    expect(reportFor('').results[0].subtitle).toMatch(/ · Test E, Test D, Test C and 2 more$/);
  });

  it('names a test repeated on the same day once, but opens the dialog with every order', () => {
    const again = labOrder('inr-2', 'International normalized ratio', '2026-09-01T08:05:00.000+0000');
    mockUsePatientOrders.mockReturnValue(ordersReturn([inr, again]));

    const [result] = reportFor('').results;
    expect(result.subtitle).toMatch(/ · International normalized ratio$/);
    expect(result.target).toEqual(dialogFor([again, inr]));
  });

  it('shows test names as written, not HTML-escaped', () => {
    mockUsePatientOrders.mockReturnValue(ordersReturn([labOrder('x', 'Na / K ratio', '2026-11-13T08:00:00.000+0000')]));

    expect(reportFor('').results[0].subtitle).toMatch(/ · Na \/ K ratio$/);
  });

  it('says there are no lab results to print, and opens the Results page, when lab results are named', () => {
    mockUsePatientOrders.mockReturnValue(ordersReturn([pendingCbc, aspirin]));

    expect(reportFor('lab results').results).toEqual([
      {
        id: 'no-lab-results',
        title: 'No lab results to print',
        subtitle: 'Open the Results page',
        target: { type: 'navigate', to: `\${openmrsSpaBase}/patient/${patientUuid}/chart/results` },
      },
    ]);
  });

  it('says no lab results match the words typed, and opens the Results page', () => {
    expect(reportFor('lab xyz').results).toEqual([
      {
        id: 'no-lab-results',
        title: 'No lab results match "xyz"',
        subtitle: 'Open the Results page',
        target: { type: 'navigate', to: `\${openmrsSpaBase}/patient/${patientUuid}/chart/results` },
      },
    ]);
  });

  it('lists nothing for /print alone, or for other words, when nothing matches', () => {
    mockUsePatientOrders.mockReturnValue(ordersReturn([pendingCbc]));
    expect(reportFor('').results).toEqual([]);

    mockUsePatientOrders.mockReturnValue(ordersReturn([inr, haemoglobin]));
    expect(reportFor('visit summary').results).toEqual([]);
  });

  it('stays idle, and asks the server nothing, for text that does not start with "print", and outside a chart', () => {
    expect(reportFor('lab results', chartContext).status).toBe('idle');
    expect(mockUsePatientOrders.mock.lastCall[0]).toBeNull();
    expect(reportFor('', { scope: 'global', locale: 'en', command: { id: 'print' } }).status).toBe('idle');
    expect(mockUsePatientOrders.mock.lastCall[0]).toBeNull();
  });

  it('answers plain text that starts with "print"', () => {
    expect(reportFor('print lab results', chartContext).results).toHaveLength(2);
  });

  it('reports loading while the orders load', () => {
    mockUsePatientOrders.mockReturnValue(ordersReturn(null, { isLoading: true }));

    expect(reportFor('').status).toBe('loading');
  });

  it('reports an unreachable server as unavailable', () => {
    mockUsePatientOrders.mockReturnValue(ordersReturn(null, { error: new TypeError('Failed to fetch') }));

    expect(reportFor('')).toEqual({
      query: '',
      title: 'Lab results',
      status: 'error',
      detail: { state: 'unavailable' },
    });
  });
});
