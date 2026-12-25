import { SearchProvider } from './search-provider.types';
import { customersProvider, leadsProvider, staffProvider, suppliersProvider } from './providers/crm.providers';
import {
  creditNotesProvider,
  invoicesProvider,
  paymentsProvider,
  purchaseOrdersProvider,
  quotationsProvider,
  salesOrdersProvider,
} from './providers/finance.providers';
import { inventoryProvider } from './providers/inventory.providers';
import { amcContractsProvider, complaintsProvider, serviceCallsProvider } from './providers/ro-service.providers';
import { mastersProvider } from './providers/masters.providers';
import { expensesProvider } from './providers/expenses.provider';

const providers: SearchProvider[] = [
  invoicesProvider,
  customersProvider,
  suppliersProvider,
  inventoryProvider,
  serviceCallsProvider,
  complaintsProvider,
  quotationsProvider,
  salesOrdersProvider,
  purchaseOrdersProvider,
  paymentsProvider,
  leadsProvider,
  amcContractsProvider,
  staffProvider,
  creditNotesProvider,
  mastersProvider,
  expensesProvider,
];

export function registerSearchProvider(provider: SearchProvider): void {
  const existingIdx = providers.findIndex((p) => p.category === provider.category);
  if (existingIdx >= 0) {
    providers[existingIdx] = provider;
  } else {
    providers.push(provider);
  }
}

export function getRegisteredProviders(): SearchProvider[] {
  return [...providers];
}
