import { Children, useState, type ReactNode } from 'react';
import { Button, Drawer, Input, Space, Tooltip } from 'antd';
import { FilterOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { useIsMobile } from '@/theme';

export interface FilterBarProps {
  search?: string;
  onSearch: (v: string) => void;
  placeholder?: string;
  children?: ReactNode;
  onReload?: () => void;
  extra?: ReactNode;
}

/**
 * Thanh lọc thông minh:
 * - Desktop: 1 hàng ngang gọn gàng (ô tìm kiếm + bộ lọc + làm mới + nút hành động).
 * - Mobile (< 768px): giữ ô tìm kiếm + nút "Bộ lọc" mở Bottom Sheet, không làm vỡ hàng.
 */
export default function FilterBar({
  search,
  onSearch,
  placeholder,
  children,
  onReload,
  extra,
}: FilterBarProps) {
  const isMobile = useIsMobile();
  const [sheetOpen, setSheetOpen] = useState(false);
  const hasFilters = Children.toArray(children).some(Boolean);

  if (isMobile) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <Input.Search
            allowClear
            defaultValue={search}
            placeholder={placeholder ?? 'Tìm theo mã, tên…'}
            onSearch={onSearch}
            enterButton={<SearchOutlined />}
            style={{ flex: 1, minWidth: 0 }}
          />
          {hasFilters && (
            <Button
              icon={<FilterOutlined />}
              onClick={() => setSheetOpen(true)}
              aria-label="Mở bộ lọc"
            >
              Lọc
            </Button>
          )}
          {onReload && (
            <Tooltip title="Tải lại">
              <Button icon={<ReloadOutlined />} onClick={onReload} aria-label="Tải lại" />
            </Tooltip>
          )}
        </div>
        {extra && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {extra}
          </div>
        )}
        {hasFilters && (
          <Drawer
            placement="bottom"
            open={sheetOpen}
            onClose={() => setSheetOpen(false)}
            height="auto"
            title="Bộ lọc"
            footer={
              <div style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}>
                <Button type="primary" block onClick={() => setSheetOpen(false)}>
                  Áp dụng
                </Button>
              </div>
            }
          >
            <div className="miho-sheet-handle" style={{ marginTop: -8, marginBottom: 12 }} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>{children}</div>
          </Drawer>
        )}
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12, alignItems: 'center' }}>
      <Input.Search
        allowClear
        defaultValue={search}
        placeholder={placeholder ?? 'Tìm theo mã, tên…'}
        onSearch={onSearch}
        enterButton={<SearchOutlined />}
        style={{ width: 280 }}
      />
      {children}
      {onReload && (
        <Tooltip title="Tải lại">
          <Button icon={<ReloadOutlined />} onClick={onReload} aria-label="Tải lại" />
        </Tooltip>
      )}
      <Space style={{ marginLeft: 'auto' }} wrap>
        {extra}
      </Space>
    </div>
  );
}
