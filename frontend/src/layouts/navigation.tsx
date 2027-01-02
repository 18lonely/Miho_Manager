import {
  ArrowBendUpLeft,
  ArrowCircleDown,
  ArrowCircleUp,
  ArrowsLeftRight,
  Bank,
  BookBookmark,
  BookOpenText,
  Buildings,
  CalendarBlank,
  ChartBar,
  ChartLineUp,
  ChartPieSlice,
  ClipboardText,
  ClockCounterClockwise,
  Coins,
  CreditCard,
  Cube,
  Database,
  FileText,
  Folders,
  Gauge,
  Gear,
  GitBranch,
  HandCoins,
  type Icon,
  ListChecks,
  Package,
  PencilLine,
  Percent,
  Printer,
  Receipt,
  Scales,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  SlidersHorizontal,
  Storefront,
  Tag,
  Terminal,
  TreeStructure,
  Truck,
  UserCircle,
  Users,
  Wallet,
  Warehouse,
  WarningCircle,
} from '@phosphor-icons/react';

export interface NavTab {
  path: string;
  label: string;
  Icon: Icon;
  permission?: string;
  /** Khi tab gom nhiều đường dẫn (vd Danh mục nền), cần ít nhất 1 quyền trong danh sách này. */
  anyPermissions?: string[];
  /** Các URL phụ cùng thuộc tab này (để active đúng tab khi F5 / vào link trực tiếp). */
  aliases?: string[];
  /** Nhãn "Sắp có" cho các màn hình chưa có backend (Placeholder). */
  comingSoon?: boolean;
  /** Từ khoá phục vụ Command Palette (Ctrl+K). */
  keywords?: string;
}

export interface NavModule {
  id: string;
  rootPath: string;
  label: string;
  Icon: Icon;
  permission?: string;
  tabs: NavTab[];
}

const BASE_CATALOG_PATHS = [
  '/admin/channels',
  '/admin/carriers',
  '/admin/units',
  '/admin/tax-rates',
  '/admin/expense-categories',
  '/admin/departments',
];

const BASE_CATALOG_PERMS: Record<string, string> = {
  '/admin/channels': 'catalog.channel.view',
  '/admin/carriers': 'catalog.carrier.view',
  '/admin/units': 'catalog.unit.view',
  '/admin/tax-rates': 'catalog.tax.view',
  '/admin/expense-categories': 'catalog.expense_category.view',
  '/admin/departments': 'catalog.department.view',
};

/**
 * 10 phân hệ cấp 1 duy nhất theo KE_HOACH_FRONT.md §4.2.
 * Toàn bộ đường dẫn con giữ nguyên 100% URL cũ để tương thích thông báo SSE / F5 / bookmark.
 */
export const NAV_MODULES: NavModule[] = [
  {
    id: 'dashboard',
    rootPath: '/',
    label: 'Tổng quan',
    Icon: Gauge,
    permission: 'report.dashboard.view',
    tabs: [],
  },
  {
    id: 'sales',
    rootPath: '/sales',
    label: 'Bán hàng',
    Icon: ShoppingCart,
    tabs: [
      { path: '/sales/orders', label: 'Đơn bán hàng', Icon: ShoppingBag, permission: 'sales.order.view', keywords: 'don ban order' },
      { path: '/sales/returns', label: 'Khách trả hàng', Icon: ArrowBendUpLeft, permission: 'sales.return.view', keywords: 'tra hang return' },
      { path: '/sales/exchanges', label: 'Khách đổi hàng', Icon: ArrowsLeftRight, permission: 'sales.return.view', keywords: 'doi hang exchange' },
      { path: '/sales/cod', label: 'Đối soát COD / sàn', Icon: Scales, permission: 'sales.cod.view', keywords: 'cod san doi soat' },
      { path: '/sales/price-lists', label: 'Bảng giá', Icon: Tag, permission: 'sales.price_list.view', keywords: 'bang gia price' },
    ],
  },
  {
    id: 'partners',
    rootPath: '/partners',
    label: 'Đối tác',
    Icon: Users,
    tabs: [
      { path: '/partners/customers', label: 'Khách hàng', Icon: UserCircle, permission: 'partner.customer.view', keywords: 'khach hang customer' },
      { path: '/partners/suppliers', label: 'Nhà cung cấp', Icon: Buildings, permission: 'partner.supplier.view', keywords: 'nha cung cap ncc supplier' },
      { path: '/partners/collectors', label: 'ĐVVC & sàn thu hộ', Icon: Truck, permission: 'partner.collector.view', keywords: 'dvvc san thu ho' },
    ],
  },
  {
    id: 'purchase',
    rootPath: '/purchase',
    label: 'Mua hàng',
    Icon: Storefront,
    tabs: [
      { path: '/purchase/orders', label: 'Đơn mua PO', Icon: ClipboardText, permission: 'purchase.order.view', keywords: 'po mua hang' },
      { path: '/purchase/landed-costs', label: 'Chi phí mua hàng', Icon: Coins, permission: 'purchase.landed_cost.view', keywords: 'chi phi mua hang landed' },
      { path: '/purchase/returns', label: 'Trả hàng NCC', Icon: ArrowBendUpLeft, permission: 'purchase.return.view', keywords: 'tra hang ncc' },
    ],
  },
  {
    id: 'products',
    rootPath: '/products',
    label: 'Sản phẩm',
    Icon: Package,
    tabs: [
      { path: '/products/list', label: 'Danh sách SP', Icon: Cube, permission: 'product.product.view', keywords: 'san pham sku bien the' },
      { path: '/products/categories', label: 'Danh mục SP', Icon: Folders, permission: 'product.category.view', keywords: 'danh muc san pham' },
    ],
  },
  {
    id: 'inventory',
    rootPath: '/inventory',
    label: 'Kho vận',
    Icon: Warehouse,
    tabs: [
      { path: '/inventory/stock', label: 'Tồn kho', Icon: Cube, permission: 'inventory.stock.view', keywords: 'ton kho the kho' },
      { path: '/inventory/receipts', label: 'Phiếu nhập', Icon: ArrowCircleDown, permission: 'inventory.receipt.view', keywords: 'nhap kho' },
      { path: '/inventory/issues', label: 'Phiếu xuất', Icon: ArrowCircleUp, permission: 'inventory.issue.view', keywords: 'xuat kho' },
      { path: '/inventory/transfers', label: 'Chuyển kho', Icon: ArrowsLeftRight, permission: 'inventory.transfer.view', keywords: 'chuyen kho' },
      { path: '/inventory/damages', label: 'Hàng lỗi / hỏng', Icon: WarningCircle, permission: 'inventory.damage.view', keywords: 'hang loi hong' },
      { path: '/inventory/counts', label: 'Kiểm kê', Icon: ListChecks, permission: 'inventory.count.view', keywords: 'kiem ke' },
      { path: '/inventory/warehouses', label: 'Kho & Vị trí', Icon: Warehouse, permission: 'inventory.warehouse.view', keywords: 'kho vi tri' },
    ],
  },
  {
    id: 'finance',
    rootPath: '/finance',
    label: 'Tài chính',
    Icon: Wallet,
    tabs: [
      { path: '/cash/vouchers', label: 'Phiếu thu / chi', Icon: Receipt, permission: 'cash.voucher.view', keywords: 'phieu thu phieu chi chuyen quy' },
      { path: '/cash/book', label: 'Sổ quỹ', Icon: BookBookmark, permission: 'cash.book.view', keywords: 'so quy tien mat' },
      { path: '/cash/accounts', label: 'Tài khoản quỹ', Icon: Bank, permission: 'cash.account.view', keywords: 'tai khoan quy ngan hang' },
      { path: '/debts/receivable', label: 'Phải thu', Icon: HandCoins, permission: 'debt.receivable.view', keywords: 'cong no phai thu ar' },
      { path: '/debts/payable', label: 'Phải trả', Icon: CreditCard, permission: 'debt.payable.view', keywords: 'cong no phai tra ap' },
      { path: '/expenses/list', label: 'Chi phí HĐ', Icon: Coins, permission: 'expense.expense.view', keywords: 'chi phi hoat dong' },
      { path: '/debts/reconciliations', label: 'Đối chiếu CN', Icon: Scales, permission: 'debt.reconciliation.view', keywords: 'doi chieu cong no' },
      { path: '/expenses/allocations', label: 'Phân bổ CP', Icon: Percent, permission: 'expense.allocation.view', keywords: 'phan bo chi phi' },
      { path: '/expenses/payrolls', label: 'Bảng lương', Icon: Users, permission: 'expense.payroll.view', keywords: 'bang luong' },
    ],
  },
  {
    id: 'accounting',
    rootPath: '/accounting',
    label: 'Kế toán',
    Icon: BookOpenText,
    tabs: [
      { path: '/accounting/journal', label: 'Sổ NKC', Icon: BookOpenText, permission: 'accounting.journal.view', keywords: 'so nhat ky chung' },
      { path: '/accounting/manual-entries', label: 'Bút toán tay', Icon: PencilLine, permission: 'accounting.journal.view', keywords: 'but toan thu cong' },
      { path: '/accounting/periods', label: 'Kỳ kế toán', Icon: CalendarBlank, permission: 'accounting.period.view', keywords: 'ky ke toan dong ky' },
      { path: '/accounting/accounts', label: 'Hệ thống TK', Icon: TreeStructure, permission: 'accounting.account.view', keywords: 'he thong tai khoan' },
      { path: '/accounting/mappings', label: 'Định khoản tự động', Icon: GitBranch, permission: 'accounting.mapping.view', keywords: 'dinh khoan anh xa' },
      { path: '/accounting/opening', label: 'Số dư đầu kỳ', Icon: FileText, permission: 'accounting.opening.view', keywords: 'so du dau ky' },
    ],
  },
  {
    id: 'reports',
    rootPath: '/reports',
    label: 'Báo cáo',
    Icon: ChartBar,
    tabs: [
      { path: '/reports/profit', label: 'Lãi lỗ', Icon: ChartLineUp, permission: 'report.profit.view', keywords: 'lai lo pnl' },
      { path: '/reports/ledger', label: 'Sổ cái & CĐPS', Icon: BookBookmark, permission: 'report.ledger.view', keywords: 'so cai can doi phat sinh' },
      { path: '/reports/reconciliation', label: 'Đối chiếu sổ', Icon: Scales, permission: 'report.ledger.view', keywords: 'doi chieu so chi tiet' },
      { path: '/reports/sales', label: 'Bán hàng', Icon: ShoppingCart, permission: 'report.sales.view', keywords: 'bao cao ban hang' },
      { path: '/reports/inventory', label: 'Xuất nhập tồn', Icon: Package, permission: 'report.inventory.view', keywords: 'xuat nhap ton' },
      { path: '/reports/debt', label: 'Công nợ', Icon: HandCoins, permission: 'report.debt.view', keywords: 'bao cao cong no' },
      { path: '/reports/cash', label: 'Dòng tiền', Icon: ChartPieSlice, permission: 'report.cash.view', keywords: 'dong tien' },
      { path: '/reports/expense', label: 'Chi phí', Icon: Coins, permission: 'report.expense.view', keywords: 'bao cao chi phi' },
    ],
  },
  {
    id: 'system',
    rootPath: '/system',
    label: 'Hệ thống',
    Icon: Gear,
    tabs: [
      { path: '/admin/users', label: 'Người dùng', Icon: Users, permission: 'admin.user.view', keywords: 'tai khoan user' },
      { path: '/admin/roles', label: 'Vai trò & quyền', Icon: ShieldCheck, permission: 'admin.role.view', keywords: 'vai tro phan quyen role' },
      {
        path: '/admin/channels',
        label: 'Danh mục nền',
        Icon: Folders,
        anyPermissions: Object.values(BASE_CATALOG_PERMS),
        aliases: BASE_CATALOG_PATHS.slice(1),
        keywords: 'kenh ban dvvc don vi tinh thue suat chi phi phong ban danh muc nen',
      },
      { path: '/admin/lookups', label: 'Lookup chung', Icon: ListChecks, permission: 'catalog.lookup.view', keywords: 'danh muc dung chung' },
      { path: '/admin/settings', label: 'Cấu hình', Icon: SlidersHorizontal, permission: 'admin.setting.view', keywords: 'cau hinh he thong' },
      { path: '/admin/print-templates', label: 'Mẫu in', Icon: Printer, permission: 'admin.print_template.view', keywords: 'mau in' },
      { path: '/monitor/activity', label: 'Nhật ký HĐ', Icon: ClockCounterClockwise, permission: 'monitor.activity.view', keywords: 'nhat ky hoat dong audit' },
      { path: '/monitor/backups', label: 'Sao lưu', Icon: Database, permission: 'monitor.backup.view', keywords: 'sao luu backup' },
      { path: '/monitor/ip-rules', label: 'Quy tắc IP', Icon: ShieldCheck, permission: 'monitor.ip.view', keywords: 'ip rate limit' },
      { path: '/monitor/tech', label: 'Nhật ký KT', Icon: Terminal, permission: 'monitor.tech.view', keywords: 'nhat ky ky thuat' },
    ],
  },
];

export function tabMatchesPath(tab: NavTab, pathname: string): boolean {
  return tab.path === pathname || !!tab.aliases?.includes(pathname);
}

/** Lọc danh sách phân hệ và tab theo quyền của người dùng hiện tại. */
export function filterModules(can: (p: string) => boolean): NavModule[] {
  return NAV_MODULES.flatMap((m) => {
    if (m.tabs.length === 0) {
      return !m.permission || can(m.permission) ? [m] : [];
    }
    const tabs = m.tabs.filter((t) => {
      if (t.anyPermissions) return t.anyPermissions.some(can);
      return !t.permission || can(t.permission);
    });
    return tabs.length ? [{ ...m, tabs }] : [];
  });
}

/** Tìm phân hệ sở hữu một đường dẫn bất kỳ (bao gồm toàn bộ URL cũ). */
export function findModuleByPath(modules: NavModule[], pathname: string): NavModule | undefined {
  if (pathname === '/') return modules.find((m) => m.rootPath === '/');
  return modules.find(
    (m) => m.rootPath === pathname || m.tabs.some((t) => tabMatchesPath(t, pathname)),
  );
}

/** Đường dẫn mặc định khi người dùng bấm vào một phân hệ cấp 1. */
export function defaultPathOf(m: NavModule): string {
  return m.tabs[0]?.path ?? m.rootPath;
}

/** Tìm quyền xem yêu cầu cho một đường dẫn. */
export function findPermissionByPath(pathname: string): string | undefined {
  if (pathname === '/') return undefined;
  if (pathname in BASE_CATALOG_PERMS) return BASE_CATALOG_PERMS[pathname];
  for (const m of NAV_MODULES) {
    if (m.rootPath === pathname && m.tabs.length === 0) return m.permission;
    const tab = m.tabs.find((t) => tabMatchesPath(t, pathname));
    if (tab) return tab.permission;
  }
  return undefined;
}

/** Tìm tên hiển thị của đường dẫn (dùng cho Placeholder / tiêu đề). */
export function findLabelByPath(pathname: string): string | undefined {
  for (const m of NAV_MODULES) {
    if (m.rootPath === pathname) return m.label;
    const tab = m.tabs.find((t) => tabMatchesPath(t, pathname));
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
  '/debts/reconciliations': () => import('@/pages/debts/DebtReconciliationsPage'),
  '/expenses/list': () => import('@/pages/expenses/ExpensesPage'),
  '/expenses/allocations': () => import('@/pages/expenses/AllocationsPage'),
  '/expenses/payrolls': () => import('@/pages/expenses/PayrollsPage'),
  '/accounting/journal': () => import('@/pages/accounting/JournalPage'),
  '/accounting/manual-entries': () => import('@/pages/accounting/ManualEntriesPage'),
  '/accounting/periods': () => import('@/pages/accounting/PeriodsPage'),
  '/accounting/accounts': () => import('@/pages/accounting/AccountsPage'),
  '/accounting/mappings': () => import('@/pages/accounting/MappingsPage'),
  '/accounting/opening': () => import('@/pages/accounting/OpeningBalancesPage'),
  '/reports/profit': () => import('@/pages/reports/ProfitPage'),
  '/reports/ledger': () => import('@/pages/accounting/LedgerPage'),
  '/reports/reconciliation': () => import('@/pages/reports/ReconciliationPage'),
  '/reports/sales': () => import('@/pages/reports/SalesReportPage'),
  '/reports/inventory': () => import('@/pages/reports/InventoryReportPage'),
  '/reports/debt': () => import('@/pages/reports/DebtReportPage'),
  '/reports/cash': () => import('@/pages/reports/CashReportPage'),
  '/reports/expense': () => import('@/pages/reports/ExpenseReportPage'),
  '/admin/users': () => import('@/pages/admin/UsersPage'),
  '/admin/roles': () => import('@/pages/admin/RolesPage'),
  '/admin/channels': () => import('@/pages/admin/BaseCatalogsPage'),
  '/admin/lookups': () => import('@/pages/admin/LookupsPage'),
  '/admin/settings': () => import('@/pages/admin/SettingsPage'),
  '/admin/print-templates': () => import('@/pages/admin/PrintTemplatesPage'),
  '/monitor/activity': () => import('@/pages/monitor/ActivityPage'),
  '/monitor/backups': () => import('@/pages/monitor/BackupsPage'),
  '/monitor/ip-rules': () => import('@/pages/monitor/IpRulesPage'),
  '/monitor/tech': () => import('@/pages/monitor/TechLogsPage'),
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
