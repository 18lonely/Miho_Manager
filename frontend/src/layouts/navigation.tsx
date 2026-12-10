import type { ReactNode } from 'react';
import {
  AccountBookOutlined,
  AppstoreOutlined,
  BarChartOutlined,
  DashboardOutlined,
  HomeOutlined,
  SettingOutlined,
  ShopOutlined,
  ShoppingCartOutlined,
  TeamOutlined,
  WalletOutlined,
} from '@ant-design/icons';

export interface NavTab {
  path: string;
  label: string;
  permission?: string;
  /** Nhóm phụ dùng cho tìm kiếm nhanh (Command Palette). */
  keywords?: string;
}

export interface NavModule {
  id: string;
  rootPath: string;
  label: string;
  icon: ReactNode;
  permission?: string;
  tabs: NavTab[];
}

/**
 * 10 phân hệ cấp 1 duy nhất theo KE_HOACH_FRONT.md §4.2.
 * Toàn bộ đường dẫn con giữ nguyên 100% URL cũ để tương thích thông báo SSE / F5 / bookmark.
 */
export const NAV_MODULES: NavModule[] = [
  {
    id: 'dashboard',
    rootPath: '/',
    label: 'Tổng quan',
    icon: <DashboardOutlined />,
    permission: 'report.dashboard.view',
    tabs: [],
  },
  {
    id: 'sales',
    rootPath: '/sales',
    label: 'Bán hàng',
    icon: <ShoppingCartOutlined />,
    tabs: [
      { path: '/sales/orders', label: 'Đơn bán hàng', permission: 'sales.order.view', keywords: 'don ban order' },
      { path: '/sales/returns', label: 'Khách trả hàng', permission: 'sales.return.view', keywords: 'tra hang return' },
      { path: '/sales/exchanges', label: 'Khách đổi hàng', permission: 'sales.return.view', keywords: 'doi hang exchange' },
      { path: '/sales/cod', label: 'Đối soát COD / sàn', permission: 'sales.cod.view', keywords: 'cod san doi soat' },
      { path: '/sales/price-lists', label: 'Bảng giá', permission: 'sales.price_list.view', keywords: 'bang gia price' },
    ],
  },
  {
    id: 'partners',
    rootPath: '/partners',
    label: 'Đối tác',
    icon: <TeamOutlined />,
    tabs: [
      { path: '/partners/customers', label: 'Khách hàng', permission: 'partner.customer.view', keywords: 'khach hang customer' },
      { path: '/partners/suppliers', label: 'Nhà cung cấp', permission: 'partner.supplier.view', keywords: 'nha cung cap ncc supplier' },
      { path: '/partners/collectors', label: 'ĐVVC & sàn thu hộ', permission: 'partner.collector.view', keywords: 'dvvc san thu ho' },
    ],
  },
  {
    id: 'purchase',
    rootPath: '/purchase',
    label: 'Mua hàng',
    icon: <ShopOutlined />,
    tabs: [
      { path: '/purchase/orders', label: 'Đơn mua PO', permission: 'purchase.order.view', keywords: 'po mua hang' },
      { path: '/purchase/landed-costs', label: 'Chi phí mua hàng', permission: 'purchase.landed_cost.view', keywords: 'chi phi mua hang landed' },
      { path: '/purchase/returns', label: 'Trả hàng NCC', permission: 'purchase.return.view', keywords: 'tra hang ncc' },
    ],
  },
  {
    id: 'products',
    rootPath: '/products',
    label: 'Sản phẩm',
    icon: <AppstoreOutlined />,
    tabs: [
      { path: '/products/list', label: 'Danh sách SP', permission: 'product.product.view', keywords: 'san pham sku bien the' },
      { path: '/products/categories', label: 'Danh mục SP', permission: 'product.category.view', keywords: 'danh muc san pham' },
    ],
  },
  {
    id: 'inventory',
    rootPath: '/inventory',
    label: 'Kho vận',
    icon: <HomeOutlined />,
    tabs: [
      { path: '/inventory/stock', label: 'Tồn kho', permission: 'inventory.stock.view', keywords: 'ton kho the kho' },
      { path: '/inventory/receipts', label: 'Phiếu nhập', permission: 'inventory.receipt.view', keywords: 'nhap kho' },
      { path: '/inventory/issues', label: 'Phiếu xuất', permission: 'inventory.issue.view', keywords: 'xuat kho' },
      { path: '/inventory/transfers', label: 'Chuyển kho', permission: 'inventory.transfer.view', keywords: 'chuyen kho' },
      { path: '/inventory/damages', label: 'Hàng lỗi / hỏng', permission: 'inventory.damage.view', keywords: 'hang loi hong' },
      { path: '/inventory/counts', label: 'Kiểm kê', permission: 'inventory.count.view', keywords: 'kiem ke' },
      { path: '/inventory/warehouses', label: 'Kho & Vị trí', permission: 'inventory.warehouse.view', keywords: 'kho vi tri' },
    ],
  },
  {
    id: 'finance',
    rootPath: '/finance',
    label: 'Tài chính',
    icon: <WalletOutlined />,
    tabs: [
      { path: '/cash/vouchers', label: 'Phiếu thu / chi', permission: 'cash.voucher.view', keywords: 'phieu thu phieu chi chuyen quy' },
      { path: '/cash/book', label: 'Sổ quỹ', permission: 'cash.book.view', keywords: 'so quy tien mat' },
      { path: '/cash/accounts', label: 'Tài khoản quỹ', permission: 'cash.account.view', keywords: 'tai khoan quy ngan hang' },
      { path: '/debts/receivable', label: 'Phải thu', permission: 'debt.receivable.view', keywords: 'cong no phai thu ar' },
      { path: '/debts/payable', label: 'Phải trả', permission: 'debt.payable.view', keywords: 'cong no phai tra ap' },
      { path: '/expenses/list', label: 'Chi phí HĐ', permission: 'expense.expense.view', keywords: 'chi phi hoat dong' },
      { path: '/debts/reconciliations', label: 'Đối chiếu CN', permission: 'debt.reconciliation.view', keywords: 'doi chieu cong no' },
      { path: '/expenses/allocations', label: 'Phân bổ CP', permission: 'expense.allocation.view', keywords: 'phan bo chi phi' },
      { path: '/expenses/payrolls', label: 'Bảng lương', permission: 'expense.payroll.view', keywords: 'bang luong' },
    ],
  },
  {
    id: 'accounting',
    rootPath: '/accounting',
    label: 'Kế toán',
    icon: <AccountBookOutlined />,
    tabs: [
      { path: '/accounting/journal', label: 'Sổ NKC', permission: 'accounting.journal.view', keywords: 'so nhat ky chung' },
      { path: '/accounting/manual-entries', label: 'Bút toán tay', permission: 'accounting.journal.view', keywords: 'but toan thu cong' },
      { path: '/accounting/periods', label: 'Kỳ kế toán', permission: 'accounting.period.view', keywords: 'ky ke toan dong ky' },
      { path: '/accounting/accounts', label: 'Hệ thống TK', permission: 'accounting.account.view', keywords: 'he thong tai khoan' },
      { path: '/accounting/mappings', label: 'Định khoản tự động', permission: 'accounting.mapping.view', keywords: 'dinh khoan anh xa' },
      { path: '/accounting/opening', label: 'Số dư đầu kỳ', permission: 'accounting.opening.view', keywords: 'so du dau ky' },
    ],
  },
  {
    id: 'reports',
    rootPath: '/reports',
    label: 'Báo cáo',
    icon: <BarChartOutlined />,
    tabs: [
      { path: '/reports/profit', label: 'Lãi lỗ', permission: 'report.profit.view', keywords: 'lai lo pnl' },
      { path: '/reports/ledger', label: 'Sổ cái & CĐPS', permission: 'report.ledger.view', keywords: 'so cai can doi phat sinh' },
      { path: '/reports/reconciliation', label: 'Đối chiếu sổ', permission: 'report.ledger.view', keywords: 'doi chieu so chi tiet' },
      { path: '/reports/sales', label: 'Bán hàng', permission: 'report.sales.view', keywords: 'bao cao ban hang' },
      { path: '/reports/inventory', label: 'Xuất nhập tồn', permission: 'report.inventory.view', keywords: 'xuat nhap ton' },
      { path: '/reports/debt', label: 'Công nợ', permission: 'report.debt.view', keywords: 'bao cao cong no' },
      { path: '/reports/cash', label: 'Dòng tiền', permission: 'report.cash.view', keywords: 'dong tien' },
      { path: '/reports/expense', label: 'Chi phí', permission: 'report.expense.view', keywords: 'bao cao chi phi' },
    ],
  },
  {
    id: 'system',
    rootPath: '/system',
    label: 'Hệ thống',
    icon: <SettingOutlined />,
    tabs: [
      { path: '/admin/users', label: 'Người dùng', permission: 'admin.user.view', keywords: 'tai khoan user' },
      { path: '/admin/roles', label: 'Vai trò & quyền', permission: 'admin.role.view', keywords: 'vai tro phan quyen role' },
      { path: '/admin/lookups', label: 'Lookup chung', permission: 'catalog.lookup.view', keywords: 'danh muc dung chung' },
      { path: '/admin/channels', label: 'Kênh bán', permission: 'catalog.channel.view', keywords: 'kenh ban' },
      { path: '/admin/carriers', label: 'ĐVVC', permission: 'catalog.carrier.view', keywords: 'don vi van chuyen' },
      { path: '/admin/units', label: 'ĐVT', permission: 'catalog.unit.view', keywords: 'don vi tinh' },
      { path: '/admin/tax-rates', label: 'Thuế suất', permission: 'catalog.tax.view', keywords: 'thue suat vat' },
      { path: '/admin/expense-categories', label: 'DM chi phí', permission: 'catalog.expense_category.view', keywords: 'danh muc chi phi' },
      { path: '/admin/departments', label: 'Phòng ban', permission: 'catalog.department.view', keywords: 'phong ban' },
      { path: '/admin/settings', label: 'Cấu hình', permission: 'admin.setting.view', keywords: 'cau hinh he thong' },
      { path: '/admin/print-templates', label: 'Mẫu in', permission: 'admin.print_template.view', keywords: 'mau in' },
      { path: '/monitor/activity', label: 'Nhật ký HĐ', permission: 'monitor.activity.view', keywords: 'nhat ky hoat dong audit' },
      { path: '/monitor/backups', label: 'Sao lưu', permission: 'monitor.backup.view', keywords: 'sao luu backup' },
      { path: '/monitor/ip-rules', label: 'Quy tắc IP', permission: 'monitor.ip.view', keywords: 'ip rate limit' },
      { path: '/monitor/tech', label: 'Nhật ký KT', permission: 'monitor.tech.view', keywords: 'nhat ky ky thuat' },
    ],
  },
];

/** Lọc danh sách phân hệ và tab theo quyền của người dùng hiện tại. */
export function filterModules(can: (p: string) => boolean): NavModule[] {
  return NAV_MODULES.flatMap((m) => {
    if (m.tabs.length === 0) {
      return !m.permission || can(m.permission) ? [m] : [];
    }
    const tabs = m.tabs.filter((t) => !t.permission || can(t.permission));
    return tabs.length ? [{ ...m, tabs }] : [];
  });
}

/** Tìm phân hệ sở hữu một đường dẫn bất kỳ (bao gồm toàn bộ URL cũ). */
export function findModuleByPath(modules: NavModule[], pathname: string): NavModule | undefined {
  if (pathname === '/') return modules.find((m) => m.rootPath === '/');
  return modules.find(
    (m) => m.rootPath === pathname || m.tabs.some((t) => t.path === pathname),
  );
}

/** Đường dẫn mặc định khi người dùng bấm vào một phân hệ cấp 1. */
export function defaultPathOf(m: NavModule): string {
  return m.tabs[0]?.path ?? m.rootPath;
}

/** Tìm quyền xem yêu cầu cho một đường dẫn. */
export function findPermissionByPath(pathname: string): string | undefined {
  if (pathname === '/') return undefined;
  for (const m of NAV_MODULES) {
    if (m.rootPath === pathname && m.tabs.length === 0) return m.permission;
    const tab = m.tabs.find((t) => t.path === pathname);
    if (tab) return tab.permission;
  }
  return undefined;
}

/** Tìm tên hiển thị của đường dẫn (dùng cho Placeholder / tiêu đề). */
export function findLabelByPath(pathname: string): string | undefined {
  for (const m of NAV_MODULES) {
    if (m.rootPath === pathname) return m.label;
    const tab = m.tabs.find((t) => t.path === pathname);
    if (tab) return tab.label;
  }
  return undefined;
}

/** Bảng ánh xạ prefetch chunk khi di chuột vào tab hoặc phân hệ. */
const PREFETCHERS: Record<string, () => Promise<unknown>> = {
  '/': () => import('@/pages/reports/DashboardPage'),
  '/sales/orders': () => import('@/pages/sales/SalesOrdersPage'),
  '/sales/returns': () => import('@/pages/sales/ReturnsPage'),
  '/sales/exchanges': () => import('@/pages/sales/ReturnsPage'),
  '/sales/cod': () => import('@/pages/sales/CodSettlementsPage'),
  '/sales/price-lists': () => import('@/pages/sales/PriceListsPage'),
  '/partners/customers': () => import('@/pages/partners/PartnersPage'),
  '/partners/suppliers': () => import('@/pages/partners/PartnersPage'),
  '/partners/collectors': () => import('@/pages/partners/PartnersPage'),
  '/purchase/orders': () => import('@/pages/purchase/PurchaseOrdersPage'),
  '/purchase/landed-costs': () => import('@/pages/purchase/LandedCostsPage'),
  '/purchase/returns': () => import('@/pages/sales/ReturnsPage'),
  '/products/list': () => import('@/pages/products/ProductsPage'),
  '/products/categories': () => import('@/pages/admin/CatalogPage'),
  '/inventory/stock': () => import('@/pages/inventory/StockPage'),
  '/inventory/receipts': () => import('@/pages/inventory/StockDocumentsPage'),
  '/inventory/issues': () => import('@/pages/inventory/StockDocumentsPage'),
  '/inventory/transfers': () => import('@/pages/inventory/TransfersPage'),
  '/inventory/damages': () => import('@/pages/inventory/DamagesPage'),
  '/inventory/counts': () => import('@/pages/inventory/CountsPage'),
  '/inventory/warehouses': () => import('@/pages/inventory/WarehousesPage'),
  '/cash/vouchers': () => import('@/pages/cash/CashVouchersPage'),
  '/cash/book': () => import('@/pages/cash/CashBookPage'),
  '/cash/accounts': () => import('@/pages/cash/CashAccountsPage'),
  '/debts/receivable': () => import('@/pages/debts/DebtsPage'),
  '/debts/payable': () => import('@/pages/debts/DebtsPage'),
  '/expenses/list': () => import('@/pages/expenses/ExpensesPage'),
  '/accounting/journal': () => import('@/pages/accounting/JournalPage'),
  '/accounting/manual-entries': () => import('@/pages/accounting/ManualEntriesPage'),
  '/accounting/periods': () => import('@/pages/accounting/PeriodsPage'),
  '/accounting/accounts': () => import('@/pages/accounting/AccountsPage'),
  '/accounting/mappings': () => import('@/pages/accounting/MappingsPage'),
  '/accounting/opening': () => import('@/pages/accounting/OpeningBalancesPage'),
  '/reports/profit': () => import('@/pages/reports/ProfitPage'),
  '/reports/ledger': () => import('@/pages/accounting/LedgerPage'),
  '/reports/reconciliation': () => import('@/pages/reports/ReconciliationPage'),
  '/admin/users': () => import('@/pages/admin/UsersPage'),
  '/admin/roles': () => import('@/pages/admin/RolesPage'),
  '/admin/lookups': () => import('@/pages/admin/LookupsPage'),
  '/admin/settings': () => import('@/pages/admin/SettingsPage'),
  '/monitor/activity': () => import('@/pages/monitor/ActivityPage'),
  '/monitor/backups': () => import('@/pages/monitor/BackupsPage'),
  '/monitor/ip-rules': () => import('@/pages/monitor/IpRulesPage'),
};

const prefetched = new Set<string>();

export function prefetchRoute(path: string) {
  if (prefetched.has(path)) return;
  const loader = PREFETCHERS[path];
  if (loader) {
    prefetched.add(path);
    void loader();
  }
}
