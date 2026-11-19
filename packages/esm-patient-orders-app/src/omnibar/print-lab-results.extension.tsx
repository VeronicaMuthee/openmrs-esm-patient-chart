import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDate, parseDate, restBaseUrl, useOpenmrsFetchAll } from '@openmrs/esm-framework';
import { careSettingUuid, type Order } from '@openmrs/esm-patient-common-lib';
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
const fillerWords = ['a', 'an', 'the', 'for', 'of', 'this', 'my', 'from', 'recent'];
const labWords = ['lab', 'labs', 'laboratory', 'result', 'results', 'test', 'tests'];
/** Words that ask for the newest day only: "/print latest lab results". */
const latestWords = ['latest', 'last', 'newest', 'most'];
/** Words that ask for today's results only. */
const todayWords = ['today', "today's", 'todays'];

/** The most tests a row names before "and 2 more". */
const maxTestsNamed = 3;

/** The most days a list shows, so the bar stays short; the Results page has the rest. */
export const maxDayRows = 5;

export interface LabPrintRequest {
  /** Whether the query names lab results, so several days are listed and an empty list says so. */
  namesLabs: boolean;
  /** Other words, each the start of a word in the test's name, such as "haem" for Haemoglobin. */
  testWords: Array<string>;
  /** Only the newest day with results ("latest", "last"), or only today's ("today"). */
  when?: 'latest' | 'today';
}

/**
 * What a query asks to print, or null when it isn't about printing. Under `/print` it is the whole
 * query; as plain text it must start with "print" ("print lab results"). "latest" or "last" asks for the
 * newest day only, "today" for today's results; "recent" asks for nothing more than the list does. Other
 * words that aren't lab words narrow the tests by name, so "/print visit summary" matches no test and
 * leaves the bar to the visit summary.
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
  const when = meaningful.some((word) => todayWords.includes(word))
    ? 'today'
    : meaningful.some((word) => latestWords.includes(word))
      ? 'latest'
      : undefined;
  const asked = meaningful.filter((word) => !latestWords.includes(word) && !todayWords.includes(word));
  return {
    namesLabs: asked.some(isLabWord) || Boolean(when),
    testWords: asked.filter((word) => !isLabWord(word)),
    ...(when && { when }),
  };
}

const testName = (order: Order) => order.concept?.display ?? order.display ?? '';

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Scripts written without spaces between words, where a test's whole name reads as one word. */
const unspacedScript =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/**
 * Whether every word typed starts a word of the test's name, ignoring case and accents: "haem" for
 * Haemoglobin, "alk phos" for Alkaline phosphatase. In a script without spaces, such as Chinese, it may
 * come anywhere in the name: "红蛋白" for 血红蛋白. As /renew matches drug names.
 */
export function testMatches(order: Order, words: Array<string>) {
  const wordsOf = (text: string) =>
    fold(text)
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean);
  const nameWords = wordsOf(testName(order));
  // Typed words are split as the name is, so "na/k" matches "Na / K ratio"
  return wordsOf(words.join(' ')).every((typed) =>
    nameWords.some(
      (nameWord) => nameWord.startsWith(typed) || (unspacedScript.test(typed) && nameWord.includes(typed)),
    ),
  );
}

export interface LabResultsDay {
  /** The day the tests were ordered, as YYYY-MM-DD in the browser's time zone. */
  day: string;
  orders: Array<Order>;
}

/** A date as YYYY-MM-DD in the browser's time zone. */
function localDay(date: Date): string {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-');
}

/**
 * The patient's completed lab orders, as the Laboratory app passes them to the same dialog, grouped by the
 * day they were ordered, newest day first.
 */
export function completedLabDays(orders: Array<Order> | null): Array<LabResultsDay> {
  const days = new Map<string, Array<Order>>();
  (orders ?? [])
    .filter((order) => order.type === ORDER_TYPES.TEST_ORDER && order.fulfillerStatus === 'COMPLETED')
    // An order is always activated, so one without a readable date is left out rather than grouped as "NaN"
    .filter((order) => order.dateActivated && !Number.isNaN(parseDate(order.dateActivated).getTime()))
    .sort((a, b) => parseDate(b.dateActivated).getTime() - parseDate(a.dateActivated).getTime())
    .forEach((order) => {
      const day = localDay(parseDate(order.dateActivated));
      days.set(day, [...(days.get(day) ?? []), order]);
    });
  return [...days].map(([day, dayOrders]) => ({ day, orders: dayOrders }));
}

/** Only what the print dialog reads from each order, rather than the whole patient with every order. */
const labOrderRepresentation =
  'custom:(uuid,orderNumber,fulfillerStatus,dateActivated,concept:(uuid,display,name:(display)),encounter:(uuid),' +
  'orderType:(uuid,display),patient:(uuid,person:(display,age,gender)))';

/**
 * All of the patient's orders, every page of them. The server returns orders oldest first, 50 to a page by
 * default, so reading only the first page would leave out the latest results. Every page is fetched again
 * when the bar opens again, not only the first, so a result completed since, which may be on a later page,
 * isn't missed.
 */
function usePatientOrdersForPrinting(patientUuid: string | null) {
  return useOpenmrsFetchAll<Order>(
    patientUuid
      ? `${restBaseUrl}/order?patient=${patientUuid}&careSetting=${careSettingUuid}&status=any` +
          `&excludeDiscontinueOrders=true&limit=100&v=${labOrderRepresentation}`
      : null,
    { swrInfiniteConfig: { revalidateAll: true } },
  );
}

/**
 * Omnibar provider (see `omnibar-contract`) for `/print` lab results. It lists the chart patient's
 * completed lab tests by the day they were ordered and opens the Laboratory app's own
 * `print-lab-results-modal` with that day's tests: the dialog previews the report, lets the user untick
 * tests, and prints only when they press Print. It never prints by itself.
 *
 * `/print` alone offers the latest day with results, if any; naming lab results lists the latest few days,
 * or says there are none; "latest" or "today" keeps the newest day or today's; other words narrow the tests
 * by name ("/print lab haemoglobin"). Each row is dated by the day the tests were ordered, and says so.
 */
const PrintLabResultsOmnibarProvider: React.FC<OmnibarProviderProps> = ({ query, context, report }) => {
  const { t } = useTranslation();
  const { patientUuid } = context;
  const request = useMemo(
    () => (patientUuid ? readLabPrintRequest(query, context.command?.id === 'print') : null),
    [patientUuid, query, context.command?.id],
  );
  const { data: orders, isLoading, error } = usePatientOrdersForPrinting(request ? patientUuid : null);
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
    // The dialog prints the patient named on the orders, so only this patient's orders are offered
    const patientOrders = (orders ?? []).filter((order) => order.patient?.uuid === patientUuid);
    const today = localDay(new Date());
    const days = completedLabDays(patientOrders)
      .map(({ day, orders: dayOrders }) => ({
        day,
        orders: dayOrders.filter((order) => testMatches(order, request.testWords)),
      }))
      .filter(({ day, orders: dayOrders }) => dayOrders.length > 0 && (request.when !== 'today' || day === today));
    const resultsPage = { type: 'navigate' as const, to: `\${openmrsSpaBase}/patient/${patientUuid}/chart/results` };
    // Naming lab results or a test lists several days; "/print" alone, or "latest", offers the newest
    const listsDays = (request.namesLabs || request.testWords.length > 0) && request.when !== 'latest';
    const shown = days.slice(0, listsDays ? maxDayRows : 1);
    const results: Array<OmnibarResult> = shown.map(({ day, orders: dayOrders }) => ({
      id: `lab-results:${day}`,
      title: t('omnibarPrintLabResults', 'Print lab results'),
      subtitle: t('omnibarLabResultsOrderedSubtitle', 'Ordered {{date}} · {{tests}}', {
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
    // Asked for lab results by name and there are none, or none match: say so, as /renew does, rather than
    // leave the bar's "Nothing matches". Under "/print" alone, or for words that name something else
    // ("/print visit summary"), there is nothing to say.
    const term = request.testWords.join(' ');
    if (!results.length && request.namesLabs) {
      results.push({
        id: 'no-lab-results',
        title: term
          ? t('omnibarNoLabResultsMatch', 'No lab results match "{{term}}"', { term, interpolation: plainText })
          : request.when === 'today'
            ? t('omnibarNoLabResultsToday', 'No lab results from today to print')
            : t('omnibarNoLabResultsToPrint', 'No lab results to print'),
        subtitle: t('omnibarOpenResultsPage', 'Open the Results page'),
        target: resultsPage,
      });
    } else if (listsDays && days.length > shown.length) {
      // Say how many days aren't listed, rather than cut the list silently
      results.push({
        id: 'more-lab-results',
        title: t('omnibarMoreLabResultDays', '{{count}} more on the Results page', {
          count: days.length - shown.length,
        }),
        subtitle: t('omnibarOpenResultsPage', 'Open the Results page'),
        target: resultsPage,
      });
    }
    report({ query, title, status: 'ready', results });
  }, [request, query, title, report, t, orders, isLoading, error, patientUuid]);

  return null;
};

export default PrintLabResultsOmnibarProvider;
