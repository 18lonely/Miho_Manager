import {
  Children,
  Fragment,
  cloneElement,
  createContext,
  isValidElement,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { Badge, Button, Drawer, Input, Select, Tooltip } from 'antd';
import { ArrowClockwise, CaretDown, Funnel, MagnifyingGlass, X } from '@phosphor-icons/react';
import { useIsMobile } from '@/theme';

const SELECT_ARROW = <CaretDown size={14} weight="regular" className="miho-select-arrow" aria-hidden="true" />;

/** Vị trí gắn hàng chip lọc nâng cao trên FilterBar (cả desktop lẫn mobile). */
export const FilterBarChipsContext = createContext<HTMLDivElement | null>(null);

export interface ActiveFilterChip {
  key: string;
  label: string;
  value: string;
  onRemove: () => void;
}

export interface FilterBarProps {
  search?: string;
  onSearch?: (v: string) => void;
  hideSearch?: boolean;
  placeholder?: string;
  children?: ReactNode;
  onReload?: () => void;
  extra?: ReactNode;
  /** Số bộ lọc đang bật (nếu bỏ trống sẽ tự đếm từ các control con có `value`/`checked`). */
  activeFilterCount?: number;
  /** Danh sách chip bộ lọc đang áp dụng (hiển thị dạng pill có nút xoá lẻ kiểu Arc UI FilterToolbar). */
  activeFilters?: ActiveFilterChip[];
  /** Nút Đặt lại bộ lọc (dùng cho hàng chip và Mobile Filter Sheet). */
  onReset?: () => void;
}

/** Tự đếm số bộ lọc đang được chọn (hỗ trợ đệ quy xuyên qua Fragment). */
function countActiveChildren(children: ReactNode): number {
  let count = 0;
  Children.forEach(children, (child) => {
    if (!isValidElement<{ value?: unknown; checked?: boolean; children?: ReactNode }>(child)) return;
    if (child.type === Fragment) {
      count += countActiveChildren(child.props.children);
      return;
    }
    const { value, checked } = child.props;
    if (checked === true) {
      count += 1;
    } else if (Array.isArray(value)) {
      if (value.some((v) => v != null && v !== '')) count += 1;
    } else if (typeof value === 'object' && value !== null && 'conditions' in value) {
      const conds = (value as { conditions?: unknown }).conditions;
      if (Array.isArray(conds)) count += conds.length;
    } else if (value !== undefined && value !== null && value !== '') {
      count += 1;
    }
  });
  return count;
}

/**
 * Tự động đồng bộ icon mũi tên Phosphor cho các `<Select>` con trong FilterBar
 * và khoá 1 dòng (`maxTagCount="responsive"`) cho `<Select mode="multiple">` để không làm lệch chiều cao thanh lọc.
 */
function enhanceFilterChildren(children: ReactNode): ReactNode {
  return Children.map(children, (child) => {
    if (!isValidElement<Record<string, unknown>>(child)) return child;
    if (child.type === Fragment) {
      return cloneElement(child as ReactElement<{ children?: ReactNode }>, {
        children: enhanceFilterChildren(child.props.children as ReactNode),
      });
    }
    if (child.type === Select) {
      const patch: Record<string, unknown> = {};
      if (child.props.suffixIcon === undefined) {
        patch.suffixIcon = SELECT_ARROW;
      }
      if ((child.props.mode === 'multiple' || child.props.mode === 'tags') && child.props.maxTagCount === undefined) {
        patch.maxTagCount = 'responsive';
      }
      return Object.keys(patch).length > 0 ? cloneElement(child, patch) : child;
    }
    return child;
  });
}

/**
 * Thanh lọc thông minh:
 * - Desktop: 1 hàng ngang gọn gàng (ô tìm kiếm + bộ lọc + làm mới + nút hành động).
 * - Mobile (< 768px): giữ ô tìm kiếm + nút "Lọc" có badge đếm số bộ lọc đang bật, mở Bottom Sheet.
 */
export default function FilterBar({
  search,
  onSearch,
  hideSearch = false,
  placeholder,
  children,
  onReload,
  extra,
  activeFilterCount,
  activeFilters,
  onReset,
}: FilterBarProps) {
  const isMobile = useIsMobile();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [spinning, setSpinning] = useState(false);
  const [draft, setDraft] = useState(search ?? '');
  const [chipsHost, setChipsHost] = useState<HTMLDivElement | null>(null);
  const spinTimerRef = useRef<number | null>(null);
  const hasFilters = Children.toArray(children).some(Boolean);
  const filterCount = activeFilterCount ?? (activeFilters ? activeFilters.length : countActiveChildren(children));
  const enhancedChildren = enhanceFilterChildren(children);

  useEffect(() => {
    setDraft(search ?? '');
  }, [search]);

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
    onSearch?.(draft);
  };

  const searchInput = (className: string) => {
    if (hideSearch || !onSearch) return null;
    return (
      <Input
        allowClear
        value={draft}
        placeholder={placeholder ?? 'Tìm theo mã, tên…'}
        className={className}
        prefix={
          <MagnifyingGlass
            className="miho-filterbar-search-icon"
            onClick={triggerSearch}
            aria-hidden="true"
          />
        }
        onPressEnter={() => onSearch(draft)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && draft) {
            e.preventDefault();
            setDraft('');
            onSearch('');
          }
        }}
        onChange={(e) => {
          const next = e.target.value;
          setDraft(next);
          if (next === '') onSearch('');
        }}
      />
    );
  };

  const activeChipsRow = activeFilters && activeFilters.length > 0 && (
    <div className="miho-filterbar-chips" role="region" aria-label="Bộ lọc đang áp dụng">
      {activeFilters.map((chip) => (
        <span key={chip.key} className="miho-filter-chip">
          <span className="miho-filter-chip-label">{chip.label}</span>
          <span className="miho-filter-chip-sep" aria-hidden="true">·</span>
          <span className="miho-filter-chip-val">{chip.value}</span>
          <button
            type="button"
            className="miho-filter-chip-remove"
            onClick={chip.onRemove}
            aria-label={`Bỏ lọc ${chip.label}: ${chip.value}`}
          >
            <X size={12} weight="bold" aria-hidden="true" />
          </button>
        </span>
      ))}
      {onReset && activeFilters.length > 1 && (
        <button type="button" className="miho-filter-chip-clear" onClick={onReset}>
          Xoá tất cả
        </button>
      )}
    </div>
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
        {activeChipsRow}
        <div ref={setChipsHost} className="miho-filterbar-extra-chips" />
        {extra && <div className="miho-filterbar-mobile-extra">{extra}</div>}
        {hasFilters && (
          <Drawer
            placement="bottom"
            open={sheetOpen}
            onClose={() => setSheetOpen(false)}
            forceRender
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
            <FilterBarChipsContext.Provider value={chipsHost}>
              <div className="miho-filterbar-sheet-body">{enhancedChildren}</div>
            </FilterBarChipsContext.Provider>
          </Drawer>
        )}
      </div>
    );
  }

  return (
    <div className="miho-filterbar-wrap">
      <div className="miho-filterbar">
        <div className="miho-filterbar-controls">
          {searchInput('miho-filterbar-search')}
          <FilterBarChipsContext.Provider value={chipsHost}>
            {enhancedChildren}
          </FilterBarChipsContext.Provider>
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
        {extra && <div className="miho-filterbar-extra">{extra}</div>}
      </div>
      {activeChipsRow}
      <div ref={setChipsHost} className="miho-filterbar-extra-chips" />
    </div>
  );
}
