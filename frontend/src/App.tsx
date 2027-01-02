import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import PageSkeleton from '@/components/ui/PageSkeleton';
import AppShell from '@/layouts/AppShell';
import { defaultPathOf, filterModules, NAV_MODULES } from '@/layouts/navigation';

// Lazy loading tầng 1: toàn bộ màn hình tách chunk riêng để tải nhanh trên mobile 4G.
const Login = lazy(() => import('@/pages/Login'));
const ChangePassword = lazy(() => import('@/pages/ChangePassword'));
const Placeholder = lazy(() => import('@/pages/Placeholder'));

const DashboardPage = lazy(() => import('@/pages/reports/DashboardPage'));
const ProfitPage = lazy(() => import('@/pages/reports/ProfitPage'));
const ReconciliationPage = lazy(() => import('@/pages/reports/ReconciliationPage'));
const SalesReportPage = lazy(() => import('@/pages/reports/SalesReportPage'));
const InventoryReportPage = lazy(() => import('@/pages/reports/InventoryReportPage'));
const DebtReportPage = lazy(() => import('@/pages/reports/DebtReportPage'));
const CashReportPage = lazy(() => import('@/pages/reports/CashReportPage'));
const ExpenseReportPage = lazy(() => import('@/pages/reports/ExpenseReportPage'));

const SalesOrdersPage = lazy(() => import('@/pages/sales/SalesOrdersPage'));
const ReturnsPage = lazy(() => import('@/pages/sales/ReturnsPage'));
const CodSettlementsPage = lazy(() => import('@/pages/sales/CodSettlementsPage'));
const PriceListsPage = lazy(() => import('@/pages/sales/PriceListsPage'));

const PartnersPage = lazy(() => import('@/pages/partners/PartnersPage'));
const ProductsPage = lazy(() => import('@/pages/products/ProductsPage'));

const PurchaseOrdersPage = lazy(() => import('@/pages/purchase/PurchaseOrdersPage'));
const LandedCostsPage = lazy(() => import('@/pages/purchase/LandedCostsPage'));

const StockPage = lazy(() => import('@/pages/inventory/StockPage'));
const StockDocumentsPage = lazy(() => import('@/pages/inventory/StockDocumentsPage'));
const TransfersPage = lazy(() => import('@/pages/inventory/TransfersPage'));
const DamagesPage = lazy(() => import('@/pages/inventory/DamagesPage'));
const CountsPage = lazy(() => import('@/pages/inventory/CountsPage'));
const WarehousesPage = lazy(() => import('@/pages/inventory/WarehousesPage'));

const CashVouchersPage = lazy(() => import('@/pages/cash/CashVouchersPage'));
const CashBookPage = lazy(() => import('@/pages/cash/CashBookPage'));
const CashAccountsPage = lazy(() => import('@/pages/cash/CashAccountsPage'));
const DebtsPage = lazy(() => import('@/pages/debts/DebtsPage'));
const DebtReconciliationsPage = lazy(() => import('@/pages/debts/DebtReconciliationsPage'));
const ExpensesPage = lazy(() => import('@/pages/expenses/ExpensesPage'));
const AllocationsPage = lazy(() => import('@/pages/expenses/AllocationsPage'));
const PayrollsPage = lazy(() => import('@/pages/expenses/PayrollsPage'));

const JournalPage = lazy(() => import('@/pages/accounting/JournalPage'));
const ManualEntriesPage = lazy(() => import('@/pages/accounting/ManualEntriesPage'));
const LedgerPage = lazy(() => import('@/pages/accounting/LedgerPage'));
const AccountsPage = lazy(() => import('@/pages/accounting/AccountsPage'));
const MappingsPage = lazy(() => import('@/pages/accounting/MappingsPage'));
const PeriodsPage = lazy(() => import('@/pages/accounting/PeriodsPage'));
const OpeningBalancesPage = lazy(() => import('@/pages/accounting/OpeningBalancesPage'));

const CatalogPage = lazy(() => import('@/pages/admin/CatalogPage'));
const BaseCatalogsPage = lazy(() => import('@/pages/admin/BaseCatalogsPage'));
const LookupsPage = lazy(() => import('@/pages/admin/LookupsPage'));
const UsersPage = lazy(() => import('@/pages/admin/UsersPage'));
const RolesPage = lazy(() => import('@/pages/admin/RolesPage'));
const SettingsPage = lazy(() => import('@/pages/admin/SettingsPage'));
const PrintTemplatesPage = lazy(() => import('@/pages/admin/PrintTemplatesPage'));

const ActivityPage = lazy(() => import('@/pages/monitor/ActivityPage'));
const BackupsPage = lazy(() => import('@/pages/monitor/BackupsPage'));
const IpRulesPage = lazy(() => import('@/pages/monitor/IpRulesPage'));
const TechLogsPage = lazy(() => import('@/pages/monitor/TechLogsPage'));

const BASE_CATALOG_PATHS = [
  '/admin/channels',
  '/admin/carriers',
  '/admin/units',
  '/admin/tax-rates',
  '/admin/expense-categories',
  '/admin/departments',
];

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) {
    return (
      <div className="miho-error-boundary">
        <PageSkeleton />
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (user.must_change_password && location.pathname !== '/change-password') {
    return <Navigate to="/change-password" replace />;
  }
  return <>{children}</>;
}

/** Chuyển hướng đường dẫn gốc của phân hệ (vd /sales) sang tab đầu tiên người dùng có quyền xem. */
function ModuleIndexRedirect({ moduleId }: { moduleId: string }) {
  const { can } = useAuth();
  const mod = filterModules(can).find((m) => m.id === moduleId);
  if (mod) return <Navigate to={defaultPathOf(mod)} replace />;
  return <Navigate to="/" replace />;
}

function Lazy({ children }: { children: ReactNode }) {
  return <Suspense fallback={<PageSkeleton />}>{children}</Suspense>;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Lazy><Login /></Lazy>} />
      <Route element={<RequireAuth><AppShell /></RequireAuth>}>
        <Route path="/" element={<Lazy><DashboardPage /></Lazy>} />
        <Route path="/change-password" element={<Lazy><ChangePassword /></Lazy>} />

        {/* Điều hướng gốc 1 cấp -> tab đầu tiên có quyền */}
        {NAV_MODULES.filter((m) => m.tabs.length > 0).map((m) => (
          <Route key={m.rootPath} path={m.rootPath} element={<ModuleIndexRedirect moduleId={m.id} />} />
        ))}

        <Route path="/admin/users" element={<Lazy><UsersPage /></Lazy>} />
        <Route path="/admin/roles" element={<Lazy><RolesPage /></Lazy>} />
        <Route path="/admin/lookups" element={<Lazy><LookupsPage /></Lazy>} />
        <Route path="/admin/settings" element={<Lazy><SettingsPage /></Lazy>} />
        <Route path="/admin/print-templates" element={<Lazy><PrintTemplatesPage /></Lazy>} />
        <Route path="/inventory/warehouses" element={<Lazy><WarehousesPage /></Lazy>} />
        <Route path="/inventory/stock" element={<Lazy><StockPage /></Lazy>} />
        <Route path="/inventory/receipts" element={<Lazy><StockDocumentsPage key="receipt" kind="receipt" /></Lazy>} />
        <Route path="/inventory/issues" element={<Lazy><StockDocumentsPage key="issue" kind="issue" /></Lazy>} />
        <Route path="/inventory/transfers" element={<Lazy><TransfersPage /></Lazy>} />
        <Route path="/inventory/damages" element={<Lazy><DamagesPage /></Lazy>} />
        <Route path="/inventory/counts" element={<Lazy><CountsPage /></Lazy>} />
        <Route path="/products/list" element={<Lazy><ProductsPage /></Lazy>} />
        <Route path="/purchase/orders" element={<Lazy><PurchaseOrdersPage /></Lazy>} />
        <Route path="/purchase/landed-costs" element={<Lazy><LandedCostsPage /></Lazy>} />
        <Route path="/sales/orders" element={<Lazy><SalesOrdersPage /></Lazy>} />
        <Route path="/sales/returns" element={<Lazy><ReturnsPage key="customer" kind="customer" /></Lazy>} />
        <Route path="/sales/exchanges" element={<Lazy><ReturnsPage key="exchange" kind="exchange" /></Lazy>} />
        <Route path="/sales/cod" element={<Lazy><CodSettlementsPage /></Lazy>} />
        <Route path="/purchase/returns" element={<Lazy><ReturnsPage key="supplier" kind="supplier" /></Lazy>} />
        <Route path="/expenses/list" element={<Lazy><ExpensesPage /></Lazy>} />
        <Route path="/expenses/allocations" element={<Lazy><AllocationsPage /></Lazy>} />
        <Route path="/expenses/payrolls" element={<Lazy><PayrollsPage /></Lazy>} />
        <Route path="/cash/vouchers" element={<Lazy><CashVouchersPage /></Lazy>} />
        <Route path="/cash/book" element={<Lazy><CashBookPage /></Lazy>} />
        <Route path="/cash/accounts" element={<Lazy><CashAccountsPage /></Lazy>} />
        <Route path="/debts/receivable" element={<Lazy><DebtsPage key="AR" side="AR" /></Lazy>} />
        <Route path="/debts/payable" element={<Lazy><DebtsPage key="AP" side="AP" /></Lazy>} />
        <Route path="/debts/reconciliations" element={<Lazy><DebtReconciliationsPage /></Lazy>} />
        <Route path="/sales/price-lists" element={<Lazy><PriceListsPage /></Lazy>} />
        <Route path="/partners/customers" element={<Lazy><PartnersPage key="customer" kind="customer" /></Lazy>} />
        <Route path="/partners/suppliers" element={<Lazy><PartnersPage key="supplier" kind="supplier" /></Lazy>} />
        <Route path="/partners/collectors" element={<Lazy><PartnersPage key="collector" kind="collector" /></Lazy>} />
        <Route path="/accounting/journal" element={<Lazy><JournalPage /></Lazy>} />
        <Route path="/accounting/manual-entries" element={<Lazy><ManualEntriesPage /></Lazy>} />
        <Route path="/accounting/accounts" element={<Lazy><AccountsPage /></Lazy>} />
        <Route path="/accounting/mappings" element={<Lazy><MappingsPage /></Lazy>} />
        <Route path="/accounting/periods" element={<Lazy><PeriodsPage /></Lazy>} />
        <Route path="/accounting/opening" element={<Lazy><OpeningBalancesPage /></Lazy>} />
        <Route path="/reports/profit" element={<Lazy><ProfitPage /></Lazy>} />
        <Route path="/reports/ledger" element={<Lazy><LedgerPage /></Lazy>} />
        <Route path="/reports/reconciliation" element={<Lazy><ReconciliationPage /></Lazy>} />
        <Route path="/reports/sales" element={<Lazy><SalesReportPage /></Lazy>} />
        <Route path="/reports/inventory" element={<Lazy><InventoryReportPage /></Lazy>} />
        <Route path="/reports/debt" element={<Lazy><DebtReportPage /></Lazy>} />
        <Route path="/reports/cash" element={<Lazy><CashReportPage /></Lazy>} />
        <Route path="/reports/expense" element={<Lazy><ExpenseReportPage /></Lazy>} />
        <Route path="/monitor/activity" element={<Lazy><ActivityPage /></Lazy>} />
        <Route path="/monitor/backups" element={<Lazy><BackupsPage /></Lazy>} />
        <Route path="/monitor/ip-rules" element={<Lazy><IpRulesPage /></Lazy>} />
        <Route path="/monitor/tech" element={<Lazy><TechLogsPage /></Lazy>} />
        <Route path="/products/categories" element={<Lazy><CatalogPage key="product-categories" catalogKey="product-categories" /></Lazy>} />
        {BASE_CATALOG_PATHS.map((path) => (
          <Route key={path} path={path} element={<Lazy><BaseCatalogsPage /></Lazy>} />
        ))}
        <Route path="*" element={<Lazy><Placeholder /></Lazy>} />
      </Route>
    </Routes>
  );
}
