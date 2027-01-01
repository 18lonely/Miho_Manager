/** Mẫu in xếp theo khối: cấu trúc lưu ở cột `print_templates.layout`, API kiểm lại (routes/print_templates.rs). */

export type PaperSize = 'A4' | 'A5' | 'K80';
export type Align = 'left' | 'center' | 'right';

interface BlockBase {
  id: string;
  /** Tên khối hiện ở màn thiết kế. */
  name: string;
  visible: boolean;
}

/** Đầu trang: logo, thông tin đơn vị lấy từ Cấu hình hệ thống; `right_text` là góc phải (vd "Mẫu số 01-VT"). */
export interface CompanyBlock extends BlockBase {
  type: 'company';
  show_logo: boolean;
  show_address: boolean;
  show_tax_code: boolean;
  show_phone: boolean;
  show_email: boolean;
  /** Chiều cao logo (mm). */
  logo_height: number;
  right_text: string;
}

/** Chữ tự do; `{bien}` thay bằng dữ liệu, `**chữ**` in đậm. */
export interface TextBlock extends BlockBase {
  type: 'text';
  text: string;
  align: Align;
  /** Cỡ chữ (px); 0 = theo cỡ chữ chung. */
  size: number;
  bold: boolean;
  italic: boolean;
  /** Ẩn khi mọi biến trong khối đều trống. */
  hide_empty: boolean;
}

export interface FieldItem {
  label: string;
  value: string;
  /** Chiếm cả hàng khi chia 2 cột. */
  full: boolean;
  /** Ẩn dòng khi mọi biến của nó đều trống. */
  hide_empty: boolean;
}

export interface FieldsBlock extends BlockBase {
  type: 'fields';
  columns: 1 | 2;
  items: FieldItem[];
}

export interface ColumnItem {
  key: string;
  label: string;
  visible: boolean;
}

export interface LinesBlock extends BlockBase {
  type: 'lines';
  /** `bill`: mỗi mặt hàng hai dòng, dùng cho giấy K80. */
  style: 'table' | 'bill';
  /** Dòng nhỏ dưới tên hàng: lô, hạn dùng, serial, ghi chú. */
  show_detail: boolean;
  columns: ColumnItem[];
}

export interface TotalItem extends ColumnItem {
  bold: boolean;
}

export interface TotalsBlock extends BlockBase {
  type: 'totals';
  rows: TotalItem[];
}

export interface SignItem {
  title: string;
  note: string;
  name: string;
}

export interface SignBlock extends BlockBase {
  type: 'sign';
  items: SignItem[];
  /** Khoảng trống để ký (mm). */
  space: number;
}

export interface DividerBlock extends BlockBase {
  type: 'divider';
}

export type Block = CompanyBlock | TextBlock | FieldsBlock | LinesBlock | TotalsBlock | SignBlock | DividerBlock;

export interface Layout {
  font: 'sans' | 'serif';
  /** Cỡ chữ chung (px). */
  font_size: number;
  /** Lề giấy (mm). */
  margin: number;
  orientation: 'portrait' | 'landscape';
  blocks: Block[];
}

/** Thông tin đơn vị ở đầu trang in (Cấu hình hệ thống). */
export interface Company {
  name: string;
  tax_code: string;
  address: string;
  phone: string;
  email: string;
  logo_url: string | null;
}

/** Dữ liệu một chứng từ đã định dạng sẵn thành chữ. */
export interface PrintData {
  title: string;
  vars: Record<string, string>;
  lines: Record<string, string>[];
}
