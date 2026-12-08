import type { ReactNode } from 'react';
import {
  AccountBookOutlined,
  AppstoreOutlined,
  AuditOutlined,
  BarChartOutlined,
  DashboardOutlined,
  DollarOutlined,
  HomeOutlined,
  MonitorOutlined,
  SettingOutlined,
  ShopOutlined,
  ShoppingCartOutlined,
  TeamOutlined,
  WalletOutlined,
} from '@ant-design/icons';

export interface MenuNode {
  key: string; // đường dẫn
  label: string;
  icon?: ReactNode;
  permission?: string; // quyền xem cần có
  children?: MenuNode[];
}

/** Cây menu theo các phân hệ trong tài liệu kế hoạch (§5). Ẩn mục người dùng không có quyền xem. */
export const MENU: MenuNode[] = [
  { key: '/', label: 'Tổng quan', icon: <DashboardOutlined />, permission: 'report.dashboard.view' },
  {
    key: '/sales', label: 'Bán hàng', icon: <ShoppingCartOutlined />, children: [
      { key: '/sales/orders', label: 'Đơn bán hàng', permission: 'sales.order.view' },
      { key: '/sales/returns', label: 'Khách trả hàng', permission: 'sales.return.view' },
      { key: '/sales/exchanges', label: 'Khách đổi hàng', permission: 'sales.return.view' },
      { key: '/sales/cod', label: 'Đối soát COD / sàn', permission: 'sales.cod.view' },
      { key: '/sales/price-lists', label: 'Bảng giá', permission: 'sales.price_list.view' },
    ],
  },
  {
    key: '/partners', label: 'Đối tác', icon: <TeamOutlined />, children: [
      { key: '/partners/customers', label: 'Khách hàng', permission: 'partner.customer.view' },
      { key: '/partners/suppliers', label: 'Nhà cung cấp', permission: 'partner.supplier.view' },
      { key: '/partners/collectors', label: 'ĐVVC & sàn thu hộ', permission: 'partner.collector.view' },
    ],
  },
  {
    key: '/purchase', label: 'Mua hàng', icon: <ShopOutlined />, children: [
      { key: '/purchase/orders', label: 'Đơn mua hàng', permission: 'purchase.order.view' },
      { key: '/purchase/landed-costs', label: 'Chi phí mua hàng', permission: 'purchase.landed_cost.view' },
      { key: '/purchase/returns', label: 'Trả hàng NCC', permission: 'purchase.return.view' },
    ],
  },
  {
    key: '/products', label: 'Sản phẩm', icon: <AppstoreOutlined />, children: [
      { key: '/products/list', label: 'Danh sách sản phẩm', permission: 'product.product.view' },
      { key: '/products/categories', label: 'Danh mục sản phẩm', permission: 'product.category.view' },
    ],
  },
  {
    key: '/inventory', label: 'Kho', icon: <HomeOutlined />, children: [
      { key: '/inventory/stock', label: 'Tồn kho & vị trí', permission: 'inventory.stock.view' },
      { key: '/inventory/receipts', label: 'Phiếu nhập', permission: 'inventory.receipt.view' },
      { key: '/inventory/issues', label: 'Phiếu xuất', permission: 'inventory.issue.view' },
      { key: '/inventory/transfers', label: 'Chuyển kho', permission: 'inventory.transfer.view' },
      { key: '/inventory/damages', label: 'Hàng lỗi / hỏng', permission: 'inventory.damage.view' },
      { key: '/inventory/counts', label: 'Kiểm kê', permission: 'inventory.count.view' },
      { key: '/inventory/warehouses', label: 'Kho & vị trí kho', permission: 'inventory.warehouse.view' },
    ],
  },
  {
    key: '/cash', label: 'Quỹ', icon: <WalletOutlined />, children: [
      { key: '/cash/vouchers', label: 'Phiếu thu / chi', permission: 'cash.voucher.view' },
      { key: '/cash/book', label: 'Sổ quỹ', permission: 'cash.book.view' },
      { key: '/cash/accounts', label: 'Tài khoản quỹ', permission: 'cash.account.view' },
    ],
  },
  {
    key: '/expenses', label: 'Chi phí', icon: <DollarOutlined />, children: [
      { key: '/expenses/list', label: 'Chi phí hoạt động', permission: 'expense.expense.view' },
      { key: '/expenses/allocations', label: 'Phân bổ chi phí', permission: 'expense.allocation.view' },
      { key: '/expenses/payrolls', label: 'Bảng lương', permission: 'expense.payroll.view' },
    ],
  },
  {
    key: '/debts', label: 'Công nợ', icon: <AuditOutlined />, children: [
      { key: '/debts/receivable', label: 'Phải thu', permission: 'debt.receivable.view' },
      { key: '/debts/payable', label: 'Phải trả', permission: 'debt.payable.view' },
      { key: '/debts/reconciliations', label: 'Đối chiếu công nợ', permission: 'debt.reconciliation.view' },
    ],
  },
  {
    key: '/accounting', label: 'Kế toán quản trị', icon: <AccountBookOutlined />, children: [
      { key: '/accounting/journal', label: 'Sổ nhật ký chung', permission: 'accounting.journal.view' },
      { key: '/accounting/manual-entries', label: 'Bút toán thủ công', permission: 'accounting.journal.view' },
      { key: '/accounting/periods', label: 'Kỳ kế toán', permission: 'accounting.period.view' },
      { key: '/accounting/accounts', label: 'Hệ thống tài khoản', permission: 'accounting.account.view' },
      { key: '/accounting/mappings', label: 'Định khoản tự động', permission: 'accounting.mapping.view' },
      { key: '/accounting/opening', label: 'Số dư đầu kỳ', permission: 'accounting.opening.view' },
    ],
  },
  {
    key: '/reports', label: 'Báo cáo', icon: <BarChartOutlined />, children: [
      { key: '/reports/sales', label: 'Bán hàng', permission: 'report.sales.view' },
      { key: '/reports/profit', label: 'Lãi lỗ', permission: 'report.profit.view' },
      { key: '/reports/inventory', label: 'Xuất nhập tồn', permission: 'report.inventory.view' },
      { key: '/reports/debt', label: 'Công nợ', permission: 'report.debt.view' },
      { key: '/reports/cash', label: 'Dòng tiền', permission: 'report.cash.view' },
      { key: '/reports/expense', label: 'Chi phí', permission: 'report.expense.view' },
      { key: '/reports/ledger', label: 'Sổ cái & CĐPS', permission: 'report.ledger.view' },
      { key: '/reports/reconciliation', label: 'Đối chiếu sổ', permission: 'report.ledger.view' },
    ],
  },
  {
    key: '/admin', label: 'Quản trị', icon: <SettingOutlined />, children: [
      { key: '/admin/lookups', label: 'Danh mục dùng chung', permission: 'catalog.lookup.view' },
      { key: '/admin/channels', label: 'Kênh bán', permission: 'catalog.channel.view' },
      { key: '/admin/carriers', label: 'Đơn vị vận chuyển', permission: 'catalog.carrier.view' },
      { key: '/admin/units', label: 'Đơn vị tính', permission: 'catalog.unit.view' },
      { key: '/admin/tax-rates', label: 'Thuế suất', permission: 'catalog.tax.view' },
      { key: '/admin/expense-categories', label: 'Danh mục chi phí', permission: 'catalog.expense_category.view' },
      { key: '/admin/departments', label: 'Phòng ban', permission: 'catalog.department.view' },
      { key: '/admin/users', label: 'Người dùng', permission: 'admin.user.view' },
      { key: '/admin/roles', label: 'Vai trò & phân quyền', permission: 'admin.role.view' },
      { key: '/admin/print-templates', label: 'Mẫu in', permission: 'admin.print_template.view' },
      { key: '/admin/settings', label: 'Cấu hình hệ thống', permission: 'admin.setting.view' },
    ],
  },
  {
    key: '/monitor', label: 'Giám sát', icon: <MonitorOutlined />, children: [
      { key: '/monitor/activity', label: 'Nhật ký hoạt động', permission: 'monitor.activity.view' },
      { key: '/monitor/tech', label: 'Nhật ký kỹ thuật', permission: 'monitor.tech.view' },
      { key: '/monitor/backups', label: 'Sao lưu', permission: 'monitor.backup.view' },
      { key: '/monitor/ip-rules', label: 'Quy tắc IP', permission: 'monitor.ip.view' },
    ],
  },
];

export function filterMenu(nodes: MenuNode[], can: (p: string) => boolean): MenuNode[] {
  return nodes.flatMap((n) => {
    if (n.children) {
      const children = filterMenu(n.children, can);
      return children.length ? [{ ...n, children }] : [];
    }
    return !n.permission || can(n.permission) ? [n] : [];
  });
}

export function findLabel(nodes: MenuNode[], path: string): string | undefined {
  for (const n of nodes) {
    if (n.key === path && !n.children) return n.label;
    if (n.children) {
      const l = findLabel(n.children, path);
      if (l) return l;
    }
  }
  return undefined;
}

/** Quyền xem cần có cho một đường dẫn (theo cây menu). */
export function findPermission(nodes: MenuNode[], path: string): string | undefined {
  for (const n of nodes) {
    if (n.key === path && !n.children) return n.permission;
    if (n.children) {
      const p = findPermission(n.children, path);
      if (p) return p;
    }
  }
  return undefined;
}
