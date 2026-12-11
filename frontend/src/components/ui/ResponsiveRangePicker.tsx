import { DatePicker, type GetProps } from 'antd';
import type { Dayjs } from 'dayjs';
import { useIsMobile } from '@/theme';

type RangePickerProps = GetProps<typeof DatePicker.RangePicker>;

interface ResponsiveRangePickerProps {
  value: [Dayjs, Dayjs];
  onChange: (range: [Dayjs, Dayjs]) => void;
  presets?: RangePickerProps['presets'];
  format?: string;
}

/**
 * Bộ chọn khoảng ngày thích ứng màn hình:
 * - Desktop: dùng AntD `DatePicker.RangePicker` chuẩn kèm presets.
 * - Mobile (< 768px): tách thành 2 ô `DatePicker` đơn (Từ ngày / Đến ngày) để lịch 1 tháng vừa khít 390px.
 */
export default function ResponsiveRangePicker({
  value,
  onChange,
  presets,
  format = 'DD/MM/YYYY',
}: ResponsiveRangePickerProps) {
  const isMobile = useIsMobile();

  if (isMobile) {
    return (
      <div className="miho-mobile-date-range">
        <DatePicker
          format={format}
          value={value[0]}
          allowClear={false}
          placeholder="Từ ngày"
          className="miho-mobile-date-input"
          onChange={(d) => {
            if (!d) return;
            const end = d.isAfter(value[1], 'day') ? d : value[1];
            onChange([d, end]);
          }}
        />
        <span className="miho-mobile-date-sep" aria-hidden="true">–</span>
        <DatePicker
          format={format}
          value={value[1]}
          allowClear={false}
          placeholder="Đến ngày"
          className="miho-mobile-date-input"
          onChange={(d) => {
            if (!d) return;
            const start = d.isBefore(value[0], 'day') ? d : value[0];
            onChange([start, d]);
          }}
        />
      </div>
    );
  }

  return (
    <DatePicker.RangePicker
      format={format}
      value={value}
      allowClear={false}
      presets={presets}
      onChange={(r) => {
        if (r?.[0] && r[1]) onChange([r[0], r[1]]);
      }}
    />
  );
}
