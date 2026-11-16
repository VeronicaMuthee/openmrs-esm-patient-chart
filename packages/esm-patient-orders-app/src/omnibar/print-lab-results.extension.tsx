import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDate, parseDate } from '@openmrs/esm-framework';
import { type Order, usePatientOrders } from '@openmrs/esm-patient-common-lib';
import { isServerUnreachable, type OmnibarProviderProps, type OmnibarResult } from '../omnibar-contract';
import { ORDER_TYPES } from '../constants/order-types';

/* The omnibar reads the /print command's texts from this module's translations, merged with other
 * modules' (the first module's label and description are used, so they don't name what this one prints):
 * t('omnibarCommand.print.label', 'Print')
 * t('omnibarCommand.print.description', 'Print a document for this patient')
 * t('omnibarCommand.print.aliases', 'print, printout')
 * t('omnibarCommand.print.examples', 'lab results')
 */

// The omnibar draws row text as plain text, so HTML-escaping would show "&#x2F;" for a "/" in a name
const plainText = { escapeValue: false };

const printWords = ['print', 'printout'];
const fillerWords = ['a', 'an', 'the', 'for', 'of', 'this', 'my'];
const labWords = ['lab', 'labs', 'laboratory', 'result', 'results', 'test', 'tests'];

/** The most tests a row names before "and 2 more". */
const maxTestsNamed = 3;

/** The most days a list shows, so the bar stays short; the Results page has the rest. */
export const maxDayRows = 5;

export interface LabPrintRequest {
  /** Whether the query names lab results, so several days are listed and an empty list says so. */
  namesLabs: boolean;
  /** Other words, each the start of a word in the test's name, such as "haem" for Haemoglobin. */
  testWords: Array<string>;
}

/**
 * What a query asks to print, or null when it isn't about printing. Under `/print` it is the whole
 * query; as plain text it must start with "print" ("print lab results"). Words that aren't lab words
 * narrow the tests by name, so "/print visit summary" matches no test and leaves the bar to the visit
 * summary.
 */
export function readLabPrintRequest(query: string, underPrintCommand: boolean): LabPrintRequest | null {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!underPrintCommand) {
    if (!printWords.includes(words[0])) {
      return null;
    }
    words.shift();
  }
  const isLabWord = (word: string) => labWords.some((labWord) => labWord.startsWith(word)) && word.length >= 2;
  const meaningful = words.filter((word) => !fillerWords.includes(word));
  return {
    namesLabs: meaningful.some(isLabWord),
    testWords: meaningful.filter((word) => !isLabWord(word)),
  };
}

const testName = (order: Order) => order.concept?.display ?? order.display ?? '';

/** Whether every word starts a word of the test's name, ignoring case and accents. */
export function testMatches(order: Order, words: Array<string>) {
  const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const nameWords = fold(testName(order)).split(/[^\p{L}\p{N}]+/u);
  return words.every((word) => nameWords.some((nameWord) => nameWord.startsWith(fold(word))));
}

export interface LabResultsDay {
  /** The day the tests were ordered, as YYYY-MM-DD in the browser's time zone. */
  day: string;
  orders: Array<Order>;
}

/**
 * The patient's completed lab orders, as the Laboratory app passes them to the same dialog, grouped by the
 * day they were ordered, newest day first.
 */
export function completedLabDays(orders: Array<Order> | null): Array<LabResultsDay> {
  const days = new Map<string, Array<Order>>();
  (orders ?? [])
    .filter((order) => order.type === ORDER_TYPES.TEST_ORDER && order.fulfillerStatus === 'COMPLETED')
    .sort((a, b) => parseDate(b.dateActivated).getTime() - parseDate(a.dateActivated).getTime())
    .forEach((order) => {
      const activated = parseDate(order.dateActivated);
      const day = [activated.getFullYear(), activated.getMonth() + 1, activated.getDate()]
        .map((part) => String(part).padStart(2, '0'))
        .join('-');
      days.set(day, [...(days.get(day) ?? []), order]);
    });
  return [...days].map(([day, dayOrders]) => ({ day, orders: dayOrders }));
}

/**
 * Omnibar provider (see `omnibar-contract`) for `/print` lab results. It lists the chart patient's
 * completed lab tests by the day they were ordered and opens the Laboratory app's own
 * `print-lab-results-modal` with that day's tests: the dialog previews the report, lets the user untick
 * tests, and prints only when they press Print. It never prints by itself.
 *
 * `/print` alone offers the latest day with results, if any; naming lab results lists the latest few days,
 * or says there are none; other words narrow the tests by name ("/print lab haemoglobin").
 */
const PrintLabResultsOmnibarProvider: React.FC<OmnibarProviderProps> = ({ query, context, report }) => {
  const { t } = useTranslation();
  const { patientUuid } = context;
  const request = useMemo(
    () => (patientUuid ? readLabPrintRequest(query, context.command?.id === 'print') : null),
    [patientUuid, query, context.command?.id],
  );
  const { data: orders, isLoading, error } = usePatientOrders(request ? patientUuid : null, 'any');
  const title = t('omnibarPrintLabResultsGroup', 'Lab results');

  useEffect(() => {
    if (!request) {
      report({ query, title, status: 'idle' });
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

    // A day can have many tests; name the first few so the row stays one line
    const testList = (dayOrders: Array<Order>) => {
      // A test repeated on the same day is named once; the dialog lists each order
      const distinct = [...new Set(dayOrders.map(testName))];
      const names = distinct.slice(0, maxTestsNamed).join(', ');
      const more = distinct.length - maxTestsNamed;
      return more > 0
        ? t('omnibarAndMoreTests', '{{names}} and {{count}} more', { names, count: more, interpolation: plainText })
        : names;
    };
    const days = completedLabDays(orders)
      .map(({ day, orders: dayOrders }) => ({
        day,
        orders: dayOrders.filter((order) => testMatches(order, request.testWords)),
      }))
      .filter(({ orders: dayOrders }) => dayOrders.length > 0);
    const results: Array<OmnibarResult> = days
      .slice(0, request.namesLabs || request.testWords.length ? maxDayRows : 1)
      .map(({ day, orders: dayOrders }) => ({
        id: `lab-results:${day}`,
        title: t('omnibarPrintLabResults', 'Print lab results'),
        subtitle: t('omnibarLabResultsDaySubtitle', '{{date}} · {{tests}}', {
          date: formatDate(parseDate(dayOrders[0].dateActivated), { time: false }),
          tests: testList(dayOrders),
          interpolation: plainText,
        }),
        // The Laboratory app's own print dialog; the host checks that patientUuid is the chart's patient
        target: {
          type: 'modal',
          modalName: 'print-lab-results-modal',
          modalProps: { orders: dayOrders, patientUuid },
        },
      }));
    // Asked for lab results by name and there are none: say so, as /pending does, rather than leave the
    // bar's "Nothing matches". Under "/print" alone, or for other words, there is nothing to say.
    if (!results.length && request.namesLabs && !request.testWords.length) {
      results.push({
        id: 'no-lab-results',
        title: t('omnibarNoLabResultsToPrint', 'No lab results to print'),
        subtitle: t('omnibarOpenResultsPage', 'Open the Results page'),
        target: { type: 'navigate', to: `\${openmrsSpaBase}/patient/${patientUuid}/chart/results` },
      });
    }
    report({ query, title, status: 'ready', results });
  }, [request, query, title, report, t, orders, isLoading, error, patientUuid]);

  return null;
};

export default PrintLabResultsOmnibarProvider;
