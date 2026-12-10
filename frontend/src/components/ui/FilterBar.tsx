import { Children, isValidElement, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Badge, Button, Drawer, Input, Tooltip, type InputRef } from 'antd';
import { ArrowClockwise, Funnel, MagnifyingGlass } from '@phosphor-icons/react';
import { useIsMobile } from '@/theme';

export interface FilterBarProps {
  search?: string;
  onSearch: (v: string) => void;
  placeholder?: string;
  children?: ReactNode;
  onReload?: () => void;
  extra?: ReactNode;
  /** Số bộ lọc đang bật (nếu bỏ trống sẽ tự đếm từ các control con có `value`/`checked`). */
  activeFilterCount?: number;
  /** Nút Đặt lại bộ lọc trong Mobile Filter Sheet. */
  onReset?: () => void;
}

/** Tự đếm số bộ lọc đang được chọn từ props `value` / `checked` của các control con. */
function countActiveChildren(children: ReactNode): number {
  let count = 0;
  Children.forEach(children, (child) => {
    if (!isValidElement<{ value?: unknown; checked?: boolean; children?: ReactNode }>(child)) return;
    const { value, checked } = child.props;
    if (checked === true) {
      count += 1;
    } else if (Array.isArray(value)) {
      if (value.some((v) => v != null && v !== '')) count += 1;
    } else if (value !== undefined && value !== null && value !== '') {
      count += 1;
    }
  });
  return count;
}

/**
 * Thanh lọc thông minh:
 * - Desktop: 1 hàng ngang gọn gàng (ô tìm kiếm + bộ lọc + làm mới + nút hành động).
 * - Mobile (< 768px): giữ ô tìm kiếm + nút "Lọc" có badge đếm số bộ lọc đang bật, mở Bottom Sheet.
 */
export default function FilterBar({
  search,
  onSearch,
  placeholder,
  children,
  onReload,
  extra,
  activeFilterCount,
  onReset,
}: FilterBarProps) {
  const isMobile = useIsMobile();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [spinning, setSpinning] = useState(false);
  const spinTimerRef = useRef<number | null>(null);
  const inputRef = useRef<InputRef>(null);
  const hasFilters = Children.toArray(children).some(Boolean);
  const filterCount = activeFilterCount ?? countActiveChildren(children);

  useEffect(() => {
    return () => {
      if (spinTimerRef.current !== null) {
        window.clearTimeout(spinTimerRef.current);
      }
    };
  }, []);

  const handleReload = useCallback(() => {
    if (!onReload) return;
    setSpinning(true);
    if (spinTimerRef.current !== null) {
      window.clearTimeout(spinTimerRef.current);
    }
    spinTimerRef.current = window.setTimeout(() => {
      setSpinning(false);
      spinTimerRef.current = null;
    }, 360);
    onReload();
  }, [onReload]);

  const triggerSearch = () => {
    onSearch(inputRef.current?.input?.value ?? '');
  };

  const searchInput = (className: string) => (
    <Input
      ref={inputRef}
      allowClear
      defaultValue={search}
      placeholder={placeholder ?? 'Tìm theo mã, tên…'}
      className={className}
      prefix={
        <MagnifyingGlass
          className="miho-filterbar-search-icon"
          onClick={triggerSearch}
          aria-hidden="true"
        />
      }
      onPressEnter={(e) => onSearch(e.currentTarget.value)}
      onChange={(e) => {
        if (e.target.value === '') onSearch('');
      }}
    />
  );

  if (isMobile) {
    return (
      <div className="miho-filterbar-mobile">
        <div className="miho-filterbar-mobile-row">
          {searchInput('miho-filterbar-mobile-search')}
          {hasFilters && (
            <Badge count={filterCount} size="small" offset={[-4, 4]}>
              <Button
                icon={<Funnel />}
                type={filterCount > 0 ? 'primary' : 'default'}
                ghost={filterCount > 0}
                onClick={() => setSheetOpen(true)}
                aria-label="Mở bộ lọc"
              >
                Lọc
              </Button>
            </Badge>
          )}
          {onReload && (
            <Tooltip title="Tải lại">
              <Button
                className="miho-filterbar-reload"
                data-spinning={spinning ? 'true' : 'false'}
                icon={<ArrowClockwise />}
                onClick={handleReload}
                aria-label="Tải lại"
              />
            </Tooltip>
          )}
        </div>
        {extra && <div className="miho-filterbar-mobile-extra">{extra}</div>}
        {hasFilters && (
          <Drawer
            placement="bottom"
            open={sheetOpen}
            onClose={() => setSheetOpen(false)}
            height="auto"
            title={filterCount > 0 ? `Bộ lọc (${filterCount})` : 'Bộ lọc'}
            footer={
              <div className="miho-filterbar-sheet-footer">
                {onReset && (
                  <Button
                    block
                    onClick={() => {
                      onReset();
                      setSheetOpen(false);
                    }}
                  >
                    Đặt lại
                  </Button>
                )}
                <Button type="primary" block onClick={() => setSheetOpen(false)}>
                  Áp dụng
                </Button>
              </div>
            }
          >
            <div className="miho-sheet-handle" />
            <div className="miho-filterbar-sheet-body">{children}</div>
          </Drawer>
        )}
      </div>
    );
  }

  return (
    <div className="miho-filterbar">
      {searchInput('miho-filterbar-search')}
      {children}
      {onReload && (
        <Tooltip title="Tải lại">
          <Button
            className="miho-filterbar-reload"
            data-spinning={spinning ? 'true' : 'false'}
            icon={<ArrowClockwise />}
            onClick={handleReload}
            aria-label="Tải lại"
          />
        </Tooltip>
      )}
      {extra && <div className="miho-filterbar-extra">{extra}</div>}
    </div>
  );
}
