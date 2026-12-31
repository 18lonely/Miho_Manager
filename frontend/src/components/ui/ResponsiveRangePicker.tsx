import { DatePicker, type GetProps } from 'antd';
import { ArrowRight, CalendarBlank } from '@phosphor-icons/react';
import type { Dayjs } from 'dayjs';
import { useIsMobile } from '@/theme';

const DATE_ICON = <CalendarBlank size={15} weight="regular" aria-hidden="true" />;
const RANGE_SEP = <ArrowRight size={13} weight="regular" aria-hidden="true" />;

type RangePickerProps = GetProps<typeof DatePicker.RangePicker>;

type ResponsiveRangePickerProps =
  | {
      allowClear?: false;
      value: [Dayjs, Dayjs];
      onChange: (range: [Dayjs, Dayjs]) => void;
      presets?: RangePickerProps['presets'];
      disabledDate?: RangePickerProps['disabledDate'];
      format?: string;
      placeholder?: [string, string];
      className?: string;
    }
  | {
      allowClear: true;
      value?: [Dayjs | null, Dayjs | null] | null;
      onChange?: (range: [Dayjs, Dayjs] | null) => void;
      presets?: RangePickerProps['presets'];
      disabledDate?: RangePickerProps['disabledDate'];
      format?: string;
      placeholder?: [string, string];
      className?: string;
    };

/**
 * Bộ chọn khoảng ngày thích ứng màn hình:
 * - Desktop: dùng AntD `DatePicker.RangePicker` chuẩn kèm presets.
 * - Mobile (< 768px): tách thành 2 ô `DatePicker` đơn (Từ ngày / Đến ngày) để lịch 1 tháng vừa khít 390px.
 */
export default function ResponsiveRangePicker(props: ResponsiveRangePickerProps) {
  const {
    value,
    presets,
    disabledDate,
    format = 'DD/MM/YYYY',
    allowClear = false,
    placeholder = ['Từ ngày', 'Đến ngày'],
    className,
  } = props;
  const isMobile = useIsMobile();
  const startVal = value?.[0] ?? null;
  const endVal = value?.[1] ?? null;

  const emit = (next: [Dayjs, Dayjs] | null) => {
    if (props.allowClear) {
      props.onChange?.(next);
    } else if (next) {
      props.onChange(next);
    }
  };

  if (isMobile) {
    return (
      <div className={className ? `miho-mobile-date-range ${className}` : 'miho-mobile-date-range'}>
        <DatePicker
          format={format}
          value={startVal}
          allowClear={allowClear}
          disabledDate={disabledDate}
          placeholder={placeholder[0]}
          suffixIcon={DATE_ICON}
          className="miho-mobile-date-input"
          onChange={(d) => {
            if (!d) {
              if (allowClear) emit(null);
              return;
            }
            const end = !endVal || d.isAfter(endVal, 'day') ? d : endVal;
            emit([d, end]);
          }}
        />
        <span className="miho-mobile-date-sep" aria-hidden="true">–</span>
        <DatePicker
          format={format}
          value={endVal}
          allowClear={allowClear}
          disabledDate={disabledDate}
          placeholder={placeholder[1]}
          suffixIcon={DATE_ICON}
          className="miho-mobile-date-input"
          onChange={(d) => {
            if (!d) {
              if (allowClear) emit(null);
              return;
            }
            const start = !startVal || d.isBefore(startVal, 'day') ? d : startVal;
            emit([start, d]);
          }}
        />
      </div>
    );
  }

  return (
    <DatePicker.RangePicker
      format={format}
      value={value ?? null}
      allowClear={allowClear}
      disabledDate={disabledDate}
      placeholder={placeholder}
      presets={presets}
      suffixIcon={DATE_ICON}
      separator={RANGE_SEP}
      className={className}
      onChange={(r) => {
        if (r?.[0] && r[1]) emit([r[0], r[1]]);
        else if (allowClear) emit(null);
      }}
    />
  );
}
