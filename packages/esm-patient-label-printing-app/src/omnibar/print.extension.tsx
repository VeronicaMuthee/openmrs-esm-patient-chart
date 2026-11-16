import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDatetime, parseDate, restBaseUrl, useOpenmrsSWR, type Visit } from '@openmrs/esm-framework';
import { isServerUnreachable, type OmnibarProviderProps, type OmnibarResult } from '../omnibar-contract';

/* The omnibar reads the /print command's texts from this module's translations, merged with other
 * modules' (the first module's label and description are used, so they don't name what this one prints):
 * t('omnibarCommand.print.label', 'Print')
 * t('omnibarCommand.print.description', 'Print a document for this patient')
 * t('omnibarCommand.print.aliases', 'print, printout')
 * t('omnibarCommand.print.examples', 'visit summary, last visit')
 */

// The omnibar draws row text as plain text, so HTML-escaping would show "&#x2F;" for a "/" in a name
const plainText = { escapeValue: false };

const printWords = ['print', 'printout'];
const fillerWords = ['a', 'an', 'the', 'for', 'of', 'this', 'my'];
const visitSummaryWords = ['visit', 'visits', 'summary', 'summaries', 'summarise', 'summarize', 'recent'];
const earlierWords = ['last', 'previous', 'past', 'earlier', 'older'];

/** The most visits a list shows, so the bar stays short; the Visits page has the rest. */
export const maxVisitRows = 5;

export interface PrintRequest {
  /** Whether the query names the visit summary, so several visits are listed instead of one. */
  listVisits: boolean;
  /** Only visits that have ended, for "last visit" or "previous visit". */
  earlierOnly: boolean;
}

/**
 * What a query asks to print, or null when it isn't about printing. Under `/print` it is the whole
 * query; as plain text the query must start with "print" ("print visit summary"), so the words alone stay
 * with other providers. Words are read as the start of a word, so the request holds while it is typed.
 * Words naming something this provider can't print yet, such as "sticker", match nothing: the request
 * comes back with nothing to list.
 */
export function readPrintRequest(query: string, underPrintCommand: boolean): PrintRequest | 'nothing' | null {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!underPrintCommand) {
    if (!printWords.includes(words[0])) {
      return null;
    }
    words.shift();
  }
  const startsOneOf = (list: Array<string>, word: string) => list.some((listWord) => listWord.startsWith(word));
  let listVisits = false;
  let earlierOnly = false;
  for (const word of words.filter((w) => !fillerWords.includes(w))) {
    if (startsOneOf(visitSummaryWords, word)) {
      listVisits = true;
    } else if (startsOneOf(earlierWords, word)) {
      listVisits = true;
      earlierOnly = true;
    } else {
      return 'nothing';
    }
  }
  return { listVisits, earlierOnly };
}

/** A visit's start, or null when it has none or it can't be read, so a bad record never breaks the list. */
function startOf(visit: Visit) {
  const start = visit.startDatetime ? parseDate(visit.startDatetime) : null;
  return start && !Number.isNaN(start.getTime()) ? start : null;
}

const visitRepresentation = 'custom:(uuid,visitType:(uuid,display),startDatetime,stopDatetime)';

/**
 * The patient's latest visits: the active one first, then newest first, as the Visits page lists them,
 * and how many visits they have in all.
 */
function useRecentVisits(patientUuid: string | null) {
  const url = patientUuid
    ? `${restBaseUrl}/visit?patient=${patientUuid}&v=${visitRepresentation}&limit=${maxVisitRows + 1}&totalCount=true`
    : null;
  const { data, error, isLoading } = useOpenmrsSWR<{ results: Array<Visit>; totalCount?: number }>(url);
  const visits = useMemo(
    () =>
      // Active first, so "/print" alone offers it, then the latest start first
      [...(data?.data?.results ?? [])].sort(
        (a, b) =>
          Number(Boolean(a.stopDatetime)) - Number(Boolean(b.stopDatetime)) ||
          (startOf(b)?.getTime() ?? 0) - (startOf(a)?.getTime() ?? 0),
      ),
    [data],
  );
  return { visits, totalCount: data?.data?.totalCount ?? visits.length, error, isLoading };
}

/**
 * Omnibar provider (see `omnibar-contract`) for `/print`. It lists what can be printed for the chart's
 * patient and opens the chart's own print dialog for it; it never prints by itself. For now that is the
 * visit summary, opened in the same `print-visit-summary-modal` as the Visits page's "Print visit
 * summary" button, which previews the PDF and leaves printing or downloading to the user.
 *
 * `/print` alone offers the active visit's summary, or the last visit's when none is active. Naming the
 * visit summary lists the latest few visits, active first; "last" or "previous" lists only visits that
 * have ended.
 *
 * Lab results are offered by the orders app's provider for the same command. Not offered yet, because the
 * chart has no dialog for them to open and a result can't act by itself:
 * the identifier sticker (the banner's menu item sends the PDF straight to the browser's print dialog)
 * and encounter printing (downloads a PDF straight away).
 */
const PrintOmnibarProvider: React.FC<OmnibarProviderProps> = ({ query, context, report }) => {
  const { t } = useTranslation();
  const { patientUuid } = context;
  const request = useMemo(
    () => (patientUuid ? readPrintRequest(query, context.command?.id === 'print') : null),
    [patientUuid, query, context.command?.id],
  );
  const wantsVisits = request !== null && request !== 'nothing';
  const { visits, totalCount, error, isLoading } = useRecentVisits(wantsVisits ? patientUuid : null);
  const title = t('omnibarVisitSummaryGroup', 'Visit summary');

  useEffect(() => {
    if (!request) {
      report({ query, title, status: 'idle' });
      return;
    }
    if (request === 'nothing') {
      report({ query, title, status: 'ready', results: [] });
      return;
    }
    if (error) {
      report({
        query,
        title,
        status: 'error',
        ...(isServerUnreachable(error) && { detail: { state: 'unavailable' as const } }),
      });
      return;
    }
    if (isLoading) {
      report({ query, title, status: 'loading' });
      return;
    }

    const visitsPage = { type: 'navigate' as const, to: `\${openmrsSpaBase}/patient/${patientUuid}/chart/visits` };
    const candidates = request.earlierOnly ? visits.filter((visit) => visit.stopDatetime) : visits;
    const shown = candidates.slice(0, request.listVisits ? maxVisitRows : 1);
    // Only the latest few are fetched, so count the rest from the server's total. An active visit left out
    // for "last visit" isn't one of them.
    const activeLeftOut = request.earlierOnly && visits.some((visit) => !visit.stopDatetime) ? 1 : 0;
    const moreVisits = Math.max(0, totalCount - activeLeftOut - shown.length);
    const results: Array<OmnibarResult> = shown.map((visit) => {
      const start = startOf(visit);
      const details = {
        visitType: visit.visitType?.display || t('omnibarVisit', 'Visit'),
        startDate: start ? formatDatetime(start) : '',
        interpolation: plainText,
      };
      // A visit without a readable start is still listed, without a date
      const subtitle = visit.stopDatetime
        ? start
          ? t('omnibarEndedVisitSubtitle', '{{visitType}} · {{startDate}}', details)
          : t('omnibarEndedVisitUndatedSubtitle', '{{visitType}}', details)
        : start
          ? t('omnibarActiveVisitSubtitle', 'Active visit · {{visitType}} · started {{startDate}}', details)
          : t('omnibarActiveVisitUndatedSubtitle', 'Active visit · {{visitType}}', details);
      return {
        id: `visit-summary:${visit.uuid}`,
        title: t('printVisitSummary', 'Print visit summary'),
        subtitle,
        // The Visits page's own preview dialog; the host checks that patientUuid is the chart's patient
        target: {
          type: 'modal',
          modalName: 'print-visit-summary-modal',
          modalProps: { visitUuid: visit.uuid, patientUuid },
        },
      };
    });
    if (!results.length) {
      results.push({
        id: 'no-visit-to-summarize',
        title: request.earlierOnly
          ? t('omnibarNoEndedVisitToSummarize', 'No ended visit to summarize')
          : t('omnibarNoVisitToSummarize', 'No visit to summarize'),
        subtitle: t('omnibarOpenVisitsPage', 'Open the Visits page'),
        target: visitsPage,
      });
    } else if (request.listVisits && moreVisits > 0) {
      // Say how many aren't listed, rather than cut the list silently
      results.push({
        id: 'more-visits',
        title: t('omnibarMoreVisits', '{{count}} more on the Visits page', { count: moreVisits }),
        subtitle: t('omnibarOpenVisitsPage', 'Open the Visits page'),
        target: visitsPage,
      });
    }
    report({ query, title, status: 'ready', results });
  }, [request, query, title, report, t, visits, totalCount, error, isLoading, patientUuid]);

  return null;
};

export default PrintOmnibarProvider;
