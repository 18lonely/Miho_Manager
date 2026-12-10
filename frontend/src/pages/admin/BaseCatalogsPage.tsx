import { useMemo } from 'react';
import { Card, Segmented } from 'antd';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import CatalogPage from './CatalogPage';

const BASE_CATALOGS = [
  { path: '/admin/channels', key: 'sales-channels', label: 'Kênh bán', perm: 'catalog.channel.view' },
  { path: '/admin/carriers', key: 'shipping-carriers', label: 'ĐVVC', perm: 'catalog.carrier.view' },
  { path: '/admin/units', key: 'units', label: 'Đơn vị tính', perm: 'catalog.unit.view' },
  { path: '/admin/tax-rates', key: 'tax-rates', label: 'Thuế suất', perm: 'catalog.tax.view' },
  { path: '/admin/expense-categories', key: 'expense-categories', label: 'DM chi phí', perm: 'catalog.expense_category.view' },
  { path: '/admin/departments', key: 'departments', label: 'Phòng ban', perm: 'catalog.department.view' },
] as const;

/** Gom 6 danh mục nền của phân hệ Hệ thống vào 1 sub-selector gọn, giữ nguyên 100% URL từng danh mục. */
export default function BaseCatalogsPage() {
  const { can } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();

  const allowed = useMemo(() => BASE_CATALOGS.filter((c) => can(c.perm)), [can]);
  const current = allowed.find((c) => c.path === pathname) ?? allowed[0];

  if (!current) return null;

  return (
    <Card
      title="Danh mục nền"
      extra={
        <div className="miho-scroll-x" style={{ maxWidth: '100%' }}>
          <Segmented
            value={current.path}
            onChange={(p) => navigate(String(p))}
            options={allowed.map((c) => ({ value: c.path, label: c.label }))}
          />
        </div>
      }
    >
      <CatalogPage key={current.key} catalogKey={current.key} compact />
    </Card>
  );
}
