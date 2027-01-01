import type { Block, DocSpec, DocType, Layout, PaperSize } from '@/print/core';

/** Một dòng mẫu in trả về từ API `/api/v1/print-templates`. */
export interface TemplateRow {
  id: number;
  doc_type: DocType;
  name: string;
  paper_size: PaperSize;
  layout: Layout;
  is_default: boolean;
  version: number;
  updated_at: string;
}

/** Trạng thái đầy đủ của một lần chỉnh sửa để phục vụ Hoàn tác / Làm lại. */
export interface EditorSnapshot {
  name: string;
  paper_size: PaperSize;
  layout: Layout;
}

export const BLOCK_TYPE_LABELS: Record<Block['type'], string> = {
  company: 'Đơn vị & logo',
  text: 'Chữ',
  fields: 'Thông tin',
  lines: 'Bảng hàng',
  totals: 'Tổng tiền',
  sign: 'Chữ ký',
  divider: 'Đường kẻ',
};

export const PAPER_OPTIONS: { value: PaperSize; label: string }[] = [
  { value: 'A4', label: 'A4' },
  { value: 'A5', label: 'A5' },
  { value: 'K80', label: 'K80' },
];

export const MAX_BLOCKS = 40;
export const MAX_FIELD_ITEMS = 40;
export const MAX_SIGN_ITEMS = 6;

export function cloneLayout(layout: Layout): Layout {
  return JSON.parse(JSON.stringify(layout)) as Layout;
}

export function cloneSnapshot(snap: EditorSnapshot): EditorSnapshot {
  return {
    name: snap.name,
    paper_size: snap.paper_size,
    layout: cloneLayout(snap.layout),
  };
}

/** Sinh mã khối duy nhất không trùng trong danh sách hiện tại. */
function nextBlockId(prefix: string, existingIds: readonly string[]): string {
  const used = new Set(existingIds);
  let i = 1;
  while (used.has(`${prefix}_${i}`)) i += 1;
  return `${prefix}_${i}`;
}

/** Tạo khối mới với dữ liệu mặc định hợp lệ theo giới hạn API. */
export function createBlock(type: Block['type'], spec: DocSpec, existingIds: readonly string[]): Block {
  const id = nextBlockId(type, existingIds);
  switch (type) {
    case 'company':
      return {
        id,
        name: 'Đơn vị & logo',
        type: 'company',
        visible: true,
        show_logo: true,
        show_address: true,
        show_tax_code: false,
        show_phone: false,
        show_email: false,
        logo_height: 14,
        right_text: '',
      };
    case 'text':
      return {
        id,
        name: 'Đoạn chữ',
        type: 'text',
        visible: true,
        text: '',
        align: 'left',
        size: 0,
        bold: false,
        italic: false,
        hide_empty: false,
      };
    case 'fields':
      return {
        id,
        name: 'Thông tin',
        type: 'fields',
        visible: true,
        columns: 2,
        items: [{ label: 'Nhãn', value: '', full: false, hide_empty: false }],
      };
    case 'lines':
      return {
        id,
        name: 'Bảng hàng',
        type: 'lines',
        visible: true,
        style: spec.paper === 'K80' ? 'bill' : 'table',
        show_detail: true,
        columns: spec.columns.map(([key, label]) => ({ key, label, visible: true })),
      };
    case 'totals':
      return {
        id,
        name: 'Tổng tiền',
        type: 'totals',
        visible: true,
        rows: spec.totals.map(([key, label]) => ({
          key,
          label,
          visible: true,
          bold: key === 'tong_tien',
        })),
      };
    case 'sign':
      return {
        id,
        name: 'Chữ ký',
        type: 'sign',
        visible: true,
        space: 18,
        items: [
          { title: 'Người lập', note: '(Ký, họ tên)', name: '' },
          { title: 'Người nhận', note: '(Ký, họ tên)', name: '' },
        ],
      };
    case 'divider':
      return {
        id,
        name: 'Đường kẻ',
        type: 'divider',
        visible: true,
      };
  }
}

/** Đổi vị trí phần tử trong mảng mà không sửa mảng gốc. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) {
    return [...list];
  }
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/** Chuẩn hoá chuỗi tiếng Việt (bỏ dấu, viết thường) để tìm biến nhanh. */
export function normalizeSearch(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .trim();
}

const TOKEN_RE = /\{([^{}\s]+)\}/g;

/** Tìm các `{bien}` không nằm trong danh sách biến hợp lệ của loại phiếu. */
export function findUnknownVars(text: string, validKeys: ReadonlySet<string>): string[] {
  if (!text) return [];
  const unknown: string[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(TOKEN_RE)) {
    const key = m[1];
    if (!validKeys.has(key) && !seen.has(key)) {
      seen.add(key);
      unknown.push(key);
    }
  }
  return unknown;
}

/** Kiểm tra giới hạn mẫu in khớp với backend trước khi gửi lưu. */
export function validateSnapshot(snap: EditorSnapshot): string | null {
  const name = snap.name.trim();
  if (!name || name.length > 255) {
    return 'Tên mẫu bắt buộc và tối đa 255 ký tự';
  }
  const { layout } = snap;
  if (!Number.isInteger(layout.font_size) || layout.font_size < 8 || layout.font_size > 24) {
    return 'Cỡ chữ chung phải từ 8 đến 24 px';
  }
  if (!Number.isFinite(layout.margin) || layout.margin < 0 || layout.margin > 40) {
    return 'Lề giấy phải từ 0 đến 40 mm';
  }
  if (layout.blocks.length < 1 || layout.blocks.length > MAX_BLOCKS) {
    return `Mẫu in cần từ 1 đến ${MAX_BLOCKS} khối`;
  }
  for (const b of layout.blocks) {
    if (b.type === 'company' && (b.logo_height < 5 || b.logo_height > 60)) {
      return `Khối "${b.name || 'Đơn vị & logo'}": chiều cao logo phải từ 5 đến 60 mm`;
    }
    if (b.type === 'text' && b.size !== 0 && (b.size < 6 || b.size > 60)) {
      return `Khối "${b.name || 'Chữ'}": cỡ chữ phải là 0 (theo cỡ chung) hoặc từ 6 đến 60 px`;
    }
    if (b.type === 'fields' && b.items.length > MAX_FIELD_ITEMS) {
      return `Khối "${b.name || 'Thông tin'}": tối đa ${MAX_FIELD_ITEMS} dòng`;
    }
    if (b.type === 'sign') {
      if (b.items.length > MAX_SIGN_ITEMS) {
        return `Khối "${b.name || 'Chữ ký'}": tối đa ${MAX_SIGN_ITEMS} chữ ký`;
      }
      if (b.space < 0 || b.space > 60) {
        return `Khối "${b.name || 'Chữ ký'}": khoảng trống để ký phải từ 0 đến 60 mm`;
      }
    }
  }
  return null;
}

/** Kích thước giấy mô phỏng ở 96dpi (1mm ≈ 3.7795px) để hiển thị xem trước đúng tỷ lệ khổ giấy. */
const MM_TO_PX = 96 / 25.4;

export function paperDimensionsPx(
  paper: PaperSize,
  orientation: Layout['orientation'],
): { width: number; height: number; isReceipt: boolean } {
  if (paper === 'K80') {
    return { width: Math.round(80 * MM_TO_PX), height: 640, isReceipt: true };
  }
  const [wMm, hMm] = paper === 'A5' ? [148, 210] : [210, 297];
  const [finalW, finalH] = orientation === 'landscape' ? [hMm, wMm] : [wMm, hMm];
  return {
    width: Math.round(finalW * MM_TO_PX),
    height: Math.round(finalH * MM_TO_PX),
    isReceipt: false,
  };
}
