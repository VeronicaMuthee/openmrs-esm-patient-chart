import React from 'react';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import { useOpenmrsSWR, type Visit } from '@openmrs/esm-framework';
import { type OmnibarContext, type OmnibarReport } from '../omnibar-contract';
import PrintOmnibarProvider, { maxVisitRows, readPrintRequest } from './print.extension';

const mockUseOpenmrsSWR = vi.mocked(useOpenmrsSWR);

// A real i18next, which HTML-escapes interpolated values by default as the app's does; the shared
// react-i18next mock only substitutes them.
vi.mock('react-i18next', async () => {
  const { default: i18next } = await import('i18next');
  const i18n = i18next.createInstance();
  await i18n.init({ lng: 'en', resources: {} });
  const t = i18n.t.bind(i18n);
  return { useTranslation: () => ({ t, i18n }) };
});

const patientUuid = 'patient-1';
const chartContext: OmnibarContext = { scope: 'patient', patientUuid, locale: 'en' };
const underPrint: OmnibarContext = { ...chartContext, command: { id: 'print' } };

function visit(uuid: string, startDatetime: string, stopDatetime: string | null, visitType = 'Facility Visit') {
  return { uuid, startDatetime, stopDatetime, visitType: { uuid: 'type', display: visitType } } as unknown as Visit;
}

const active = visit('active', '2026-09-29T09:49:00.000+0000', null);
const septemberVisit = visit('sep', '2026-09-15T07:00:00.000+0000', '2026-09-15T08:30:00.000+0000');
const augustVisit = visit('aug', '2026-08-05T06:00:00.000+0000', '2026-08-05T07:15:00.000+0000', 'OPD / Triage');

function visitsReturn(results: Array<Visit>, rest: object = {}) {
  return { data: { data: { results } }, error: undefined, isLoading: false, ...rest } as unknown as ReturnType<
    typeof useOpenmrsSWR
  >;
}

function reportFor(query: string, context: OmnibarContext = underPrint) {
  const report = vi.fn<(report: OmnibarReport) => void>();
  render(<PrintOmnibarProvider query={query} context={context} report={report} />);
  return report.mock.calls.at(-1)[0];
}

const summaryOf = (visitUuid: string) => ({
  type: 'modal',
  modalName: 'print-visit-summary-modal',
  modalProps: { visitUuid, patientUuid },
});

describe('readPrintRequest', () => {
  it.each([
    ['', true, { listVisits: false, earlierOnly: false }],
    ['visit summary', true, { listVisits: true, earlierOnly: false }],
    ['vis', true, { listVisits: true, earlierOnly: false }],
    ['summary', true, { listVisits: true, earlierOnly: false }],
    ['the last visit', true, { listVisits: true, earlierOnly: true }],
    ['previous', true, { listVisits: true, earlierOnly: true }],
    ['sticker', true, 'nothing'],
    ['lab results', true, 'nothing'],
    ['print', false, { listVisits: false, earlierOnly: false }],
    ['Print visit summary', false, { listVisits: true, earlierOnly: false }],
    ['printout last visit', false, { listVisits: true, earlierOnly: true }],
    ['print sticker', false, 'nothing'],
    ['visit summary', false, null],
    ['printer', false, null],
    ['how do I print labels', false, null],
  ])('reads %j (under /print: %s) as %j', (query, underPrintCommand, expected) => {
    expect(readPrintRequest(query, underPrintCommand)).toEqual(expected);
  });
});

describe('PrintOmnibarProvider', () => {
  beforeEach(() => {
    mockUseOpenmrsSWR.mockReturnValue(visitsReturn([augustVisit, active, septemberVisit]));
  });

  it("offers the active visit's summary for /print alone, opening the Visits page's preview dialog", () => {
    const report = reportFor('');

    expect(report.status).toBe('ready');
    expect(report.title).toBe('Visit summary');
    expect(report.results).toEqual([
      {
        id: 'visit-summary:active',
        title: 'Print visit summary',
        subtitle: expect.stringMatching(/^Active visit · Facility Visit · started /),
        target: summaryOf('active'),
      },
    ]);
  });

  it("asks only for this patient's visits", () => {
    reportFor('');

    expect(mockUseOpenmrsSWR).toHaveBeenLastCalledWith(expect.stringContaining(`/visit?patient=${patientUuid}&`));
  });

  it("offers the last visit's summary when none is active", () => {
    mockUseOpenmrsSWR.mockReturnValue(visitsReturn([augustVisit, septemberVisit]));

    const [result] = reportFor('').results;

    expect(result.target).toEqual(summaryOf('sep'));
    expect(result.subtitle).toMatch(/^Facility Visit · /);
  });

  it('lists the latest visits, active first, when the visit summary is named', () => {
    const report = reportFor('visit summary');

    expect(report.results.map((result) => result.target)).toEqual([
      summaryOf('active'),
      summaryOf('sep'),
      summaryOf('aug'),
    ]);
    // Shown as written, not HTML-escaped
    expect(report.results[2].subtitle).toMatch(/^OPD \/ Triage · /);
  });

  it('lists only visits that have ended for "last visit"', () => {
    const report = reportFor('last visit');

    expect(report.results.map((result) => result.id)).toEqual(['visit-summary:sep', 'visit-summary:aug']);
  });

  it(`lists at most ${maxVisitRows} visits`, () => {
    const many = Array.from({ length: maxVisitRows + 1 }, (_, i) =>
      visit(`v${i}`, `2026-0${i + 1}-01T08:00:00.000+0000`, `2026-0${i + 1}-01T09:00:00.000+0000`),
    );
    mockUseOpenmrsSWR.mockReturnValue(visitsReturn(many));

    expect(reportFor('visits').results).toHaveLength(maxVisitRows);
  });

  it('says there is no visit to summarise, and opens the Visits page, when the patient has none', () => {
    mockUseOpenmrsSWR.mockReturnValue(visitsReturn([]));

    expect(reportFor('').results).toEqual([
      {
        id: 'no-visit-to-summarise',
        title: 'No visit to summarise',
        subtitle: 'Open the Visits page',
        target: { type: 'navigate', to: `\${openmrsSpaBase}/patient/${patientUuid}/chart/visits` },
      },
    ]);
  });

  it('says there is no visit to summarise for "last visit" when only the active visit exists', () => {
    mockUseOpenmrsSWR.mockReturnValue(visitsReturn([active]));

    expect(reportFor('last visit').results.map((result) => result.id)).toEqual(['no-visit-to-summarise']);
  });

  it('lists nothing, and asks the server nothing, for something it cannot print yet', () => {
    const report = reportFor('sticker');

    expect(report).toEqual({ query: 'sticker', title: 'Visit summary', status: 'ready', results: [] });
    expect(mockUseOpenmrsSWR).toHaveBeenLastCalledWith(null);
  });

  it('stays idle for plain text that does not start with "print", and outside a chart', () => {
    expect(reportFor('visit summary', chartContext).status).toBe('idle');
    expect(reportFor('', { scope: 'global', locale: 'en', command: { id: 'print' } }).status).toBe('idle');
    expect(mockUseOpenmrsSWR).toHaveBeenLastCalledWith(null);
  });

  it('answers plain text that starts with "print"', () => {
    expect(reportFor('print visit summary', chartContext).results).toHaveLength(3);
  });

  it('reports loading while the visits load', () => {
    mockUseOpenmrsSWR.mockReturnValue(visitsReturn([], { data: undefined, isLoading: true }));

    expect(reportFor('').status).toBe('loading');
  });

  it('reports an unreachable server as unavailable', () => {
    mockUseOpenmrsSWR.mockReturnValue(visitsReturn([], { data: undefined, error: new TypeError('Failed to fetch') }));

    expect(reportFor('')).toEqual({
      query: '',
      title: 'Visit summary',
      status: 'error',
      detail: { state: 'unavailable' },
    });
  });
});
