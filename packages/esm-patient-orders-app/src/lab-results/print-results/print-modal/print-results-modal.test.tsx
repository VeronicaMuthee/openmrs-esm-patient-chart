import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type Order } from '@openmrs/esm-patient-common-lib';
import { useLabEncounter, useOrderConceptByUuid } from '../../lab-results.resource';
import PrintResultsModal from './print-results-modal';

vi.mock('../../lab-results.resource', () => ({
  useLabEncounter: vi.fn(),
  useOrderConceptByUuid: vi.fn(),
}));

vi.mock('@openmrs/esm-patient-common-lib', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useReferenceRanges: () => ({ ranges: new Map(), isLoading: false }),
}));

const mockUseLabEncounter = vi.mocked(useLabEncounter);
const mockUseOrderConceptByUuid = vi.mocked(useOrderConceptByUuid);

function labOrder(uuid: string, test: string, gender = 'F'): Order {
  return {
    uuid,
    orderNumber: `ORD-${uuid}`,
    dateActivated: '2026-11-13T08:00:00.000+0000',
    concept: { uuid: `${uuid}-concept`, display: test },
    encounter: { uuid: `${uuid}-encounter` },
    orderType: { display: 'Test Order' },
    patient: { uuid: 'patient-1', person: { display: 'Mary Achieng', age: 36, gender } },
  } as unknown as Order;
}

const glucose = labOrder('glu', 'Glucose');
const haemoglobin = labOrder('hb', 'Haemoglobin');

/** Answers each test's concept, and its result, or an error for the tests named in `failing`. */
function serve(failing: Array<string> = []) {
  mockUseOrderConceptByUuid.mockImplementation(
    (uuid) =>
      ({ concept: { uuid, display: uuid, setMembers: [] }, isLoading: false, error: null }) as unknown as ReturnType<
        typeof useOrderConceptByUuid
      >,
  );
  mockUseLabEncounter.mockImplementation(
    (encounterUuid) =>
      (failing.some((uuid) => encounterUuid === `${uuid}-encounter`)
        ? { encounter: undefined, isLoading: false, error: new Error('Internal Server Error') }
        : {
            encounter: { patient: { uuid: 'patient-1' }, obs: [] },
            isLoading: false,
            error: null,
          }) as unknown as ReturnType<typeof useLabEncounter>,
  );
}

describe('PrintResultsModal', () => {
  beforeEach(() => serve());

  it.each([
    ['M', 'Male'],
    ['F', 'Female'],
    ['O', 'Other'],
    ['U', 'Unknown'],
  ])('prints the sex recorded as %s as %s', (gender, shown) => {
    render(<PrintResultsModal orders={[labOrder('glu', 'Glucose', gender)]} closeModal={vi.fn()} />);

    expect(screen.getByText(`Gender: ${shown}`)).toBeInTheDocument();
  });

  it('keeps a result that failed to load from printing as an empty table, until it is unticked', async () => {
    serve(['hb']);
    render(<PrintResultsModal orders={[glucose, haemoglobin]} closeModal={vi.fn()} />);

    expect(screen.getByText('Some results couldn’t be loaded')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Haemoglobin: this result couldn’t be loaded');
    expect(screen.getByRole('button', { name: 'Print' })).toBeDisabled();

    await userEvent.click(screen.getByRole('checkbox', { name: /Haemoglobin/ }));

    expect(screen.getByRole('button', { name: 'Print' })).toBeEnabled();
    expect(screen.queryByText('Some results couldn’t be loaded')).not.toBeInTheDocument();
  });

  it('offers Print when every result loaded', () => {
    render(<PrintResultsModal orders={[glucose, haemoglobin]} closeModal={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'Print' })).toBeEnabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
