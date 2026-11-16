import { defineConfigSchema, getAsyncLifecycle, getSyncLifecycle } from '@openmrs/esm-framework';
import { createDashboardLink } from '@openmrs/esm-patient-common-lib';
import { configSchema } from './config-schema';
import { ordersDashboardMeta } from './dashboard.meta';
import { withProviderBoundary } from './omnibar-contract';
import OrdersSummary from './orders-summary/orders-summary.component';

export const importTranslation = require.context('../translations', false, /.json$/, 'lazy');

const moduleName = '@openmrs/esm-patient-orders-app';

const options = {
  featureName: 'patient-orders',
  moduleName,
};

export function startupApp() {
  defineConfigSchema(moduleName, configSchema);
}

export const orderBasketWorkspace = getAsyncLifecycle(() => import('./order-basket/order-basket.workspace'), options);

// The `exported…` names are referenced by other apps' routes.json. They are the same components as
// the patient chart's: all of them take the patient / visit as window props.
export const exportedOrderBasketWorkspace = getAsyncLifecycle(
  () => import('./order-basket/order-basket.workspace'),
  options,
);

export const testResultsFormWorkspace = getAsyncLifecycle(
  () => import('./lab-results/lab-results-form.workspace'),
  options,
);

// Referenced by other apps' routes.json (e.g. the Laboratory app). The same component as
// `testResultsFormWorkspace`: it takes the patient as a window prop (still accepting it as a deprecated
// workspace prop).
export const exportedTestResultsFormWorkspace = getAsyncLifecycle(
  () => import('./lab-results/lab-results-form.workspace'),
  options,
);

export const orderPriceDetailsExtension = getAsyncLifecycle(
  () => import('./components/order-price-details.component'),
  options,
);
export const orderStockDetailsExtension = getAsyncLifecycle(
  () => import('./components/order-stock-details.component'),
  options,
);

export const ShoppingCartIcon = getAsyncLifecycle(
  () => import('./order-basket-action-button/order-basket-action-button.component'),
  options,
);

export const ordersDashboardLink =
  // t('Orders', 'Orders')
  getSyncLifecycle(
    createDashboardLink({
      ...ordersDashboardMeta,
    }),
    options,
  );

export const ordersDashboard = getSyncLifecycle(OrdersSummary, options);
export const labResult = getAsyncLifecycle(() => import('./lab-results/lab-result.component'), options);
export const printLabResultModal = getAsyncLifecycle(
  () => import('./lab-results/print-results/print-modal/print-results-modal'),
  options,
);

export const addGeneralOrderWorkspace = getAsyncLifecycle(
  () => import('./order-basket/general-order-type/add-general-order/add-general-order.workspace'),
  options,
);

export const exportedAddGeneralOrderWorkspace = getAsyncLifecycle(
  () => import('./order-basket/general-order-type/add-general-order/add-general-order.workspace'),
  options,
);

export const drugPinButton = getAsyncLifecycle(() => import('./order-favorites/drug-actions-menu.component'), options);

export const drugOrderPinAction = getAsyncLifecycle(
  () => import('./order-favorites/drug-order-pin-action.component'),
  options,
);

export const drugFavoritesListExtension = getAsyncLifecycle(
  () => import('./order-favorites/drug-favorites-list.component'),
  options,
);

// Loaded only when the omnibar mounts its providers, and wrapped so a failure stays in its own group
export const pendingLabsOmnibarProvider = getAsyncLifecycle(
  () =>
    import('./omnibar/pending-labs.extension').then(({ default: Provider }) => ({
      default: withProviderBoundary(Provider, 'pending-labs-omnibar-provider'),
    })),
  { featureName: 'pending-labs-omnibar-provider', moduleName },
);

// Loaded only when the omnibar mounts its providers, and wrapped so a failure stays in its own group
export const printLabResultsOmnibarProvider = getAsyncLifecycle(
  () =>
    import('./omnibar/print-lab-results.extension').then(({ default: Provider }) => ({
      default: withProviderBoundary(Provider, 'print-lab-results-omnibar-provider'),
    })),
  { featureName: 'print-lab-results-omnibar-provider', moduleName },
);
