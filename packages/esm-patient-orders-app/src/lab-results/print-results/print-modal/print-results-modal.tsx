import React, { useCallback, useState, useMemo, useRef } from 'react';
import classNames from 'classnames';
import { capitalize } from 'lodash-es';
import { Button, ModalBody, ModalFooter, Checkbox, InlineNotification } from '@carbon/react';
import { useReactToPrint } from 'react-to-print';
import { useTranslation } from 'react-i18next';
import { useSession, formatDatetime, parseDate } from '@openmrs/esm-framework';
import { type Order } from '@openmrs/esm-patient-common-lib';
import PrintableReport from '../print-preview/print-preview.component';
import styles from './print-results-modal.scss';

type PrintResultsModalProps = {
  orders: Array<Order>;
  closeModal: () => void;
};

const PrintResultsModal: React.FC<PrintResultsModalProps> = ({ orders, closeModal }) => {
  const { t } = useTranslation();
  const [selectedOrders, setSelectedOrders] = useState<Set<string>>(new Set(orders.map((order) => order.uuid)));
  const contentToPrintRef = useRef<HTMLDivElement>(null);
  const setIsPrinting = useState(false)[1];
  const { sessionLocation } = useSession();
  const location = sessionLocation?.display;
  // Tests whose result failed to load; printing them would read as "no result" on paper
  const [failedOrders, setFailedOrders] = useState<Set<string>>(new Set());
  const handleLoadFailed = useCallback((orderUuid: string, failed: boolean) => {
    setFailedOrders((current) => {
      if (current.has(orderUuid) === failed) {
        return current;
      }
      const next = new Set(current);
      if (failed) {
        next.add(orderUuid);
      } else {
        next.delete(orderUuid);
      }
      return next;
    });
  }, []);

  const handleOrderSelection = (orderId: string, isSelected: boolean) => {
    const newSelection = new Set(selectedOrders);
    if (isSelected) {
      newSelection.add(orderId);
    } else {
      newSelection.delete(orderId);
    }
    setSelectedOrders(newSelection);
  };

  const filteredOrders = useMemo(() => {
    return orders.filter((order) => selectedOrders.has(order.uuid));
  }, [orders, selectedOrders]);

  const handlePrint = useReactToPrint({
    content: () => contentToPrintRef.current,
    onBeforeGetContent: () => {
      setIsPrinting(true);
      return Promise.resolve();
    },
    onAfterPrint: () => {
      setIsPrinting(false);
    },
    pageStyle: `
      @media print {
        body {
          height: auto !important;
      }

      }
    `,
  });
  const firstOrder = filteredOrders[0];
  const printsAFailure = filteredOrders.some((order) => failedOrders.has(order.uuid));
  const sexes: Record<string, string> = {
    M: t('male', 'Male'),
    F: t('female', 'Female'),
    O: t('other', 'Other'),
    U: t('unknown', 'Unknown'),
  };
  const sex = sexes[firstOrder?.patient?.person?.gender] ?? '--';
  return (
    <>
      <ModalBody className={classNames(styles.modalBody, styles.modalContentWrapper)}>
        <div className={styles.selectionPanel}>
          <h4 className={styles.titleHeader}>{capitalize(t('selectTestsToPrint', 'Select tests to print'))}</h4>
          {printsAFailure && (
            <InlineNotification
              kind="error"
              lowContrast
              hideCloseButton
              title={t('someResultsCouldNotLoad', 'Some results couldn’t be loaded')}
              subtitle={t('untickToPrintRest', 'Untick them to print the rest, or close and try again.')}
            />
          )}
          <div className={styles.checkboxList}>
            {orders.map((order) => (
              <Checkbox
                key={order.uuid}
                id={order.uuid}
                labelText={
                  <span className={styles.checkboxLabel}>
                    {capitalize(order.concept.display || order.concept.name?.display || '--')} ({order.orderNumber})
                  </span>
                }
                checked={selectedOrders.has(order.uuid)}
                onChange={(_, { checked }) => handleOrderSelection(order.uuid, checked)}
                className={styles.checkboxItem}
              />
            ))}
          </div>
        </div>

        <div className={styles.previewPanel}>
          <div ref={contentToPrintRef}>
            <div className={styles.printContent}>
              {filteredOrders.length > 0 && (
                <>
                  <div className={styles.printableHeader}>
                    <p className={styles.titleHeader}>{capitalize(t('laboratoryReport', 'Laboratory Report'))}</p>
                  </div>

                  <div className={styles.printableBody}>
                    <div className={styles.testResultDetails}>
                      <p className={styles.itemLabel}>
                        {capitalize(t('name', 'Name'))}: {firstOrder?.patient?.person?.display}
                      </p>
                      <p className={styles.itemLabel}>
                        {capitalize(t('age', 'Age'))}: {firstOrder?.patient?.person?.age}
                      </p>
                      <p className={styles.itemLabel}>
                        {capitalize(t('gender', 'Gender'))}: {sex}
                      </p>
                    </div>

                    <div className={styles.facilityDetails}>
                      <p className={styles.itemLabel}>{capitalize(location)}</p>
                      <span className={styles.itemLabel}>
                        {formatDatetime(parseDate(firstOrder.dateActivated), { mode: 'standard', noToday: true })}
                      </span>
                    </div>
                  </div>
                  <p className={styles.testDoneHeader}>{capitalize(t('testDone', 'Test done'))}</p>
                </>
              )}

              {filteredOrders.map((order, index) => (
                <div key={order.uuid} className={styles.printableReport}>
                  <PrintableReport order={order} key={index} index={index} onLoadFailed={handleLoadFailed} />
                </div>
              ))}
            </div>
          </div>
        </div>
      </ModalBody>
      <ModalFooter>
        <Button kind="secondary" onClick={closeModal}>
          {t('discard', 'Discard')}
        </Button>
        <Button type="submit" onClick={handlePrint} disabled={filteredOrders.length === 0 || printsAFailure}>
          {t('print', 'Print')}
        </Button>
      </ModalFooter>
    </>
  );
};

export default PrintResultsModal;
