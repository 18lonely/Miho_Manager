import type { ReactNode } from 'react';
import { Spin } from 'antd';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import MainLayout from '@/layouts/MainLayout';
import ChangePassword from '@/pages/ChangePassword';
import Login from '@/pages/Login';
import Placeholder from '@/pages/Placeholder';
import AccountsPage from '@/pages/accounting/AccountsPage';
import JournalPage from '@/pages/accounting/JournalPage';
import ManualEntriesPage from '@/pages/accounting/ManualEntriesPage';
import LedgerPage from '@/pages/accounting/LedgerPage';
import MappingsPage from '@/pages/accounting/MappingsPage';
import OpeningBalancesPage from '@/pages/accounting/OpeningBalancesPage';
import PeriodsPage from '@/pages/accounting/PeriodsPage';
import CatalogPage from '@/pages/admin/CatalogPage';
import CashAccountsPage from '@/pages/cash/CashAccountsPage';
import CashBookPage from '@/pages/cash/CashBookPage';
import CashVouchersPage from '@/pages/cash/CashVouchersPage';
import DebtsPage from '@/pages/debts/DebtsPage';
import ExpensesPage from '@/pages/expenses/ExpensesPage';
import LookupsPage from '@/pages/admin/LookupsPage';
import RolesPage from '@/pages/admin/RolesPage';
import SettingsPage from '@/pages/admin/SettingsPage';
import UsersPage from '@/pages/admin/UsersPage';
import StockDocumentsPage from '@/pages/inventory/StockDocumentsPage';
import StockPage from '@/pages/inventory/StockPage';
import TransfersPage from '@/pages/inventory/TransfersPage';
import DamagesPage from '@/pages/inventory/DamagesPage';
import CountsPage from '@/pages/inventory/CountsPage';
import WarehousesPage from '@/pages/inventory/WarehousesPage';
import ActivityPage from '@/pages/monitor/ActivityPage';
import BackupsPage from '@/pages/monitor/BackupsPage';
import IpRulesPage from '@/pages/monitor/IpRulesPage';
import PartnersPage from '@/pages/partners/PartnersPage';
import ProductsPage from '@/pages/products/ProductsPage';
import PurchaseOrdersPage from '@/pages/purchase/PurchaseOrdersPage';
import LandedCostsPage from '@/pages/purchase/LandedCostsPage';
import PriceListsPage from '@/pages/sales/PriceListsPage';
import SalesOrdersPage from '@/pages/sales/SalesOrdersPage';
import ReturnsPage from '@/pages/sales/ReturnsPage';
import CodSettlementsPage from '@/pages/sales/CodSettlementsPage';
import DashboardPage from '@/pages/reports/DashboardPage';
import ProfitPage from '@/pages/reports/ProfitPage';
import ReconciliationPage from '@/pages/reports/ReconciliationPage';

/** Màn danh mục dùng chung bộ CRUD: đường dẫn → khoá danh mục ở API. */
const CATALOG_ROUTES: Record<string, string> = {
  '/admin/channels': 'sales-channels',
  '/admin/carriers': 'shipping-carriers',
  '/admin/units': 'units',
  '/admin/tax-rates': 'tax-rates',
  '/admin/expense-categories': 'expense-categories',
  '/admin/departments': 'departments',
  '/products/categories': 'product-categories',
};

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Spin fullscreen />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (user.must_change_password && location.pathname !== '/change-password') {
    return <Navigate to="/change-password" replace />;
  }
  return <>{children}</>;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route element={<RequireAuth><MainLayout /></RequireAuth>}>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/change-password" element={<ChangePassword />} />
        <Route path="/admin/users" element={<UsersPage />} />
        <Route path="/admin/roles" element={<RolesPage />} />
        <Route path="/admin/lookups" element={<LookupsPage />} />
        <Route path="/admin/settings" element={<SettingsPage />} />
        <Route path="/inventory/warehouses" element={<WarehousesPage />} />
        <Route path="/inventory/stock" element={<StockPage />} />
        <Route path="/inventory/receipts" element={<StockDocumentsPage key="receipt" kind="receipt" />} />
        <Route path="/inventory/issues" element={<StockDocumentsPage key="issue" kind="issue" />} />
        <Route path="/inventory/transfers" element={<TransfersPage />} />
        <Route path="/inventory/damages" element={<DamagesPage />} />
        <Route path="/inventory/counts" element={<CountsPage />} />
        <Route path="/products/list" element={<ProductsPage />} />
        <Route path="/purchase/orders" element={<PurchaseOrdersPage />} />
        <Route path="/purchase/landed-costs" element={<LandedCostsPage />} />
        <Route path="/sales/orders" element={<SalesOrdersPage />} />
        <Route path="/sales/returns" element={<ReturnsPage key="customer" kind="customer" />} />
        <Route path="/sales/exchanges" element={<ReturnsPage key="exchange" kind="exchange" />} />
        <Route path="/sales/cod" element={<CodSettlementsPage />} />
        <Route path="/purchase/returns" element={<ReturnsPage key="supplier" kind="supplier" />} />
        <Route path="/expenses/list" element={<ExpensesPage />} />
        <Route path="/cash/vouchers" element={<CashVouchersPage />} />
        <Route path="/cash/book" element={<CashBookPage />} />
        <Route path="/cash/accounts" element={<CashAccountsPage />} />
        <Route path="/debts/receivable" element={<DebtsPage key="AR" side="AR" />} />
        <Route path="/debts/payable" element={<DebtsPage key="AP" side="AP" />} />
        <Route path="/sales/price-lists" element={<PriceListsPage />} />
        <Route path="/partners/customers" element={<PartnersPage key="customer" kind="customer" />} />
        <Route path="/partners/suppliers" element={<PartnersPage key="supplier" kind="supplier" />} />
        <Route path="/partners/collectors" element={<PartnersPage key="collector" kind="collector" />} />
        <Route path="/accounting/journal" element={<JournalPage />} />
        <Route path="/accounting/manual-entries" element={<ManualEntriesPage />} />
        <Route path="/accounting/accounts" element={<AccountsPage />} />
        <Route path="/accounting/mappings" element={<MappingsPage />} />
        <Route path="/accounting/periods" element={<PeriodsPage />} />
        <Route path="/accounting/opening" element={<OpeningBalancesPage />} />
        <Route path="/reports/profit" element={<ProfitPage />} />
        <Route path="/reports/ledger" element={<LedgerPage />} />
        <Route path="/reports/reconciliation" element={<ReconciliationPage />} />
        <Route path="/monitor/activity" element={<ActivityPage />} />
        <Route path="/monitor/backups" element={<BackupsPage />} />
        <Route path="/monitor/ip-rules" element={<IpRulesPage />} />
        {Object.entries(CATALOG_ROUTES).map(([path, key]) => (
          <Route key={path} path={path} element={<CatalogPage key={key} catalogKey={key} />} />
        ))}
        <Route path="*" element={<Placeholder />} />
      </Route>
    </Routes>
  );
}
