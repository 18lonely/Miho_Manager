import type {
  Block, ColumnItem, CompanyBlock, FieldItem, Layout, PaperSize, PrintData, SignItem, TextBlock, TotalItem,
} from './layout';

/** Loại phiếu có mẫu in; khoá khớp `DOC_TYPES` trong routes/print_templates.rs. */
export type DocType =
  | 'SALES_ORDER' | 'DELIVERY_NOTE' | 'SALES_BILL' | 'PURCHASE_ORDER' | 'STOCK_RECEIPT' | 'STOCK_ISSUE'
  | 'CASH_RECEIPT' | 'CASH_PAYMENT' | 'CASH_TRANSFER';

export interface DocSpec {
  type: DocType;
  label: string;
  paper: PaperSize;
  /** Biến chèn được vào chữ: [mã, tên]. */
  vars: [string, string][];
  /** Cột của bảng hàng; rỗng khi phiếu không có dòng hàng. */
  columns: [string, string][];
  /** Dòng của khối tổng tiền. */
  totals: [string, string][];
  /** Mẫu gốc. */
  layout: Layout;
  /** Dữ liệu mẫu để xem trước. */
  sample: PrintData;
}

// ---------------------------------------------------------------- dựng khối

const company = (right_text = ''): CompanyBlock => ({
  id: 'company', name: 'Đơn vị & logo', type: 'company', visible: true, show_logo: true, show_address: true, show_tax_code: false,
  show_phone: false, show_email: false, logo_height: 14, right_text,
});
const text = (id: string, name: string, value: string, o: Partial<TextBlock> = {}): TextBlock => ({
  id, name, type: 'text', visible: true, text: value, align: 'left', size: 0, bold: false, italic: false, hide_empty: false, ...o,
});
const title = (value: string, size = 20) => text('title', 'Tiêu đề', value, { align: 'center', size, bold: true });
const fields = (columns: 1 | 2, items: [string, string, ('full' | 'hide')?][]): Block => ({
  id: 'fields', name: 'Thông tin', type: 'fields', visible: true, columns,
  items: items.map(([label, value, flag]): FieldItem => ({ label, value, full: flag === 'full', hide_empty: flag === 'hide' })),
});
const pickCols = (all: [string, string][], shown: string[]): ColumnItem[] => all.map(([key, label]) => ({ key, label, visible: shown.includes(key) }));
const lines = (all: [string, string][], shown: string[], style: 'table' | 'bill' = 'table'): Block => ({
  id: 'lines', name: 'Bảng hàng', type: 'lines', visible: true, style, show_detail: true, columns: pickCols(all, shown),
});
const totals = (all: [string, string][], shown: string[], bold: string): Block => ({
  id: 'totals', name: 'Tổng tiền', type: 'totals', visible: true,
  rows: pickCols(all, shown).map((r): TotalItem => ({ ...r, bold: r.key === bold })),
});
const sign = (items: [string, string?][], space = 18): Block => ({
  id: 'sign', name: 'Chữ ký', type: 'sign', visible: true, space,
  items: items.map(([t, name]): SignItem => ({ title: t, note: '(Ký, họ tên)', name: name ?? '' })),
});
const layout = (font: Layout['font'], blocks: Block[], o: Partial<Layout> = {}): Layout => ({
  font, font_size: font === 'serif' ? 14 : 13, margin: 12, orientation: 'portrait', blocks, ...o,
});

// ---------------------------------------------------------------- đơn bán

const SO_VARS: [string, string][] = [
  ['so_phieu', 'Số đơn'], ['ngay', 'Ngày giờ đặt'], ['ngay_hen_giao', 'Ngày hẹn giao'], ['khach_hang', 'Tên khách hàng'], ['ma_khach', 'Mã khách'],
  ['mst_khach', 'MST khách'], ['nguoi_nhan', 'Người nhận'], ['sdt_nhan', 'SĐT nhận hàng'], ['dia_chi_giao', 'Địa chỉ giao'],
  ['nhan_vien', 'NV phụ trách'], ['kenh_ban', 'Kênh bán'], ['kho', 'Kho xuất'], ['dvvc', 'Đơn vị vận chuyển'], ['ma_van_don', 'Mã vận đơn'],
  ['thu_ho', 'Thu hộ (COD)'], ['tam_tinh', 'Tạm tính'], ['chiet_khau_don', 'Chiết khấu đơn'], ['thue', 'Thuế GTGT'], ['phi_ship', 'Phí vận chuyển'],
  ['tong_tien', 'Tổng thanh toán'], ['da_thu', 'Đã thu'], ['con_lai', 'Còn phải thu'], ['ghi_chu', 'Ghi chú'], ['nguoi_lap', 'Người lập'],
];
const SALE_COLS: [string, string][] = [
  ['stt', '#'], ['sku', 'SKU'], ['ten_hang', 'Tên hàng'], ['dvt', 'ĐVT'], ['so_luong', 'SL'], ['don_gia', 'Đơn giá'], ['chiet_khau', 'Chiết khấu'],
  ['thue_suat', 'VAT'], ['tien_thue', 'Tiền thuế'], ['thanh_tien', 'Thành tiền'],
];
const SALE_TABLE = ['stt', 'sku', 'ten_hang', 'dvt', 'so_luong', 'don_gia', 'chiet_khau', 'thue_suat', 'thanh_tien'];
const SO_TOTALS: [string, string][] = [
  ['tam_tinh', 'Tạm tính'], ['chiet_khau_don', 'Chiết khấu đơn'], ['thue', 'Thuế GTGT'], ['phi_ship', 'Phí vận chuyển'], ['tong_tien', 'Tổng thanh toán'],
  ['da_thu', 'Đã thu'], ['con_lai', 'Còn phải thu'],
];
const SO_SHOWN = ['tam_tinh', 'chiet_khau_don', 'thue', 'phi_ship', 'tong_tien'];
const SAMPLE_LINES = [
  { stt: '1', sku: 'AO-DO-M', ten_hang: 'Áo thun cổ tròn - Đỏ, M', chi_tiet: '', dvt: 'Cái', so_luong: '2', don_gia: '150.000', chiet_khau: '30.000', thue_suat: '8%', tien_thue: '21.600', thanh_tien: '291.600' },
  { stt: '2', sku: 'KEM-50', ten_hang: 'Kem dưỡng da 50ml', chi_tiet: 'Lô L2701 · HSD 30/06/2028', dvt: 'Hộp', so_luong: '1', don_gia: '320.000', chiet_khau: '0', thue_suat: '10%', tien_thue: '32.000', thanh_tien: '352.000' },
];
const SO_SAMPLE: PrintData = {
  title: 'DH270100001',
  vars: {
    so_phieu: 'DH270100001', ngay: '15/01/2027 09:30', ngay_hen_giao: '17/01/2027', khach_hang: 'Nguyễn Văn An', ma_khach: 'KH00012', mst_khach: '0312345678',
    nguoi_nhan: 'Nguyễn Văn An', sdt_nhan: '0901234567', dia_chi_giao: '12 Lê Lợi, Quận 1, TP. Hồ Chí Minh', nhan_vien: 'Trần Thị Bình', kenh_ban: 'Website',
    kho: 'Kho chính', dvvc: 'GHN', ma_van_don: 'GHN123456', thu_ho: '673.600', tam_tinh: '590.000', chiet_khau_don: '0', thue: '53.600', phi_ship: '30.000',
    tong_tien: '673.600', da_thu: '0', con_lai: '673.600', ghi_chu: 'Giao giờ hành chính', nguoi_lap: 'Trần Thị Bình',
  },
  lines: SAMPLE_LINES,
};

// ---------------------------------------------------------------- đơn mua

const PO_VARS: [string, string][] = [
  ['so_phieu', 'Số đơn'], ['ngay', 'Ngày đặt'], ['ngay_du_kien', 'Ngày dự kiến nhận'], ['nha_cung_cap', 'Nhà cung cấp'], ['ma_ncc', 'Mã NCC'],
  ['mst_ncc', 'MST NCC'], ['dia_chi_ncc', 'Địa chỉ NCC'], ['sdt_ncc', 'Điện thoại NCC'], ['kho', 'Kho nhận'], ['nguoi_mua', 'Người mua'],
  ['dieu_khoan', 'Điều khoản thanh toán'], ['tam_tinh', 'Tạm tính'], ['chiet_khau_don', 'Chiết khấu đơn'], ['thue', 'Thuế GTGT'], ['tong_tien', 'Tổng thanh toán'],
  ['ghi_chu', 'Ghi chú'], ['nguoi_lap', 'Người lập'], ['nguoi_duyet', 'Người duyệt'],
];
const PO_TOTALS: [string, string][] = [['tam_tinh', 'Tạm tính'], ['chiet_khau_don', 'Chiết khấu đơn'], ['thue', 'Thuế GTGT'], ['tong_tien', 'Tổng thanh toán']];

// ---------------------------------------------------------------- phiếu kho

const STOCK_VARS: [string, string][] = [
  ['so_phieu', 'Số phiếu'], ['ngay', 'Ngày phiếu'], ['doi_tac', 'Người giao / nhận hàng'], ['ly_do', 'Lý do nhập / xuất'], ['kho', 'Kho'],
  ['so_hoa_don', 'Số hoá đơn NCC'], ['ngay_hoa_don', 'Ngày hoá đơn NCC'], ['tinh_trang', 'Ghi chú huỷ / phiếu đảo'], ['tong_tien', 'Tổng giá trị'],
  ['bang_chu', 'Tổng tiền bằng chữ'], ['ghi_chu', 'Ghi chú'], ['nguoi_lap', 'Người lập'], ['nguoi_ghi_so', 'Người ghi sổ'],
];
const STOCK_COLS: [string, string][] = [
  ['stt', 'STT'], ['ten_hang', 'Tên, nhãn hiệu, quy cách, phẩm chất'], ['sku', 'Mã số'], ['dvt', 'ĐVT'], ['so_luong', 'Số lượng'], ['don_gia', 'Đơn giá'],
  ['thanh_tien', 'Thành tiền'],
];
const STOCK_TOTALS: [string, string][] = [['tong_tien', 'Cộng']];
const allKeys = (v: [string, string][]) => v.map(([k]) => k);

function stockSpec(receipt: boolean): DocSpec {
  const signs: [string, string?][] = [['Người lập phiếu', '{nguoi_lap}'], [receipt ? 'Người giao hàng' : 'Người nhận hàng'], ['Thủ kho'], ['Kế toán trưởng']];
  if (!receipt) signs.push(['Giám đốc']);
  return {
    type: receipt ? 'STOCK_RECEIPT' : 'STOCK_ISSUE', label: receipt ? 'Phiếu nhập kho' : 'Phiếu xuất kho', paper: 'A4',
    vars: STOCK_VARS, columns: STOCK_COLS, totals: STOCK_TOTALS,
    layout: layout('serif', [
      company(`**Mẫu số ${receipt ? '01-VT' : '02-VT'}**`),
      title(receipt ? 'PHIẾU NHẬP KHO' : 'PHIẾU XUẤT KHO'),
      text('number', 'Số và ngày', 'Ngày {ngay} — Số: **{so_phieu}**', { align: 'center' }),
      text('state', 'Ghi chú huỷ / đảo', '{tinh_trang}', { align: 'center', italic: true, hide_empty: true }),
      fields(1, [
        [receipt ? 'Họ tên người giao' : 'Họ tên người nhận hàng', '**{doi_tac}**'], [receipt ? 'Lý do nhập' : 'Lý do xuất kho', '{ly_do}'],
        ['Ghi chú', '{ghi_chu}', 'hide'], ...(receipt ? [['Theo hoá đơn', 'số {so_hoa_don} ngày {ngay_hoa_don}', 'hide'] as [string, string, 'hide']] : []),
        [receipt ? 'Nhập tại kho' : 'Xuất tại kho', '{kho}'],
      ]),
      lines(STOCK_COLS, allKeys(STOCK_COLS)),
      totals(STOCK_TOTALS, ['tong_tien'], 'tong_tien'),
      text('words', 'Tiền bằng chữ', 'Tổng số tiền (viết bằng chữ): {bang_chu}', { italic: true, hide_empty: true }),
      text('attached', 'Chứng từ kèm theo', 'Số chứng từ gốc kèm theo: ................'),
      text('sign_date', 'Ngày ký', 'Ngày ..... tháng ..... năm .........', { align: 'right', italic: true }),
      sign(signs, 20),
    ]),
    sample: {
      title: 'PN270100001',
      vars: {
        so_phieu: receipt ? 'PN270100001' : 'PX270100001', ngay: '15/01/2027', doi_tac: 'Công ty TNHH Minh Long', ly_do: receipt ? 'Nhập mua hàng' : 'Xuất bán',
        kho: 'Kho chính', so_hoa_don: receipt ? '0000123' : '', ngay_hoa_don: receipt ? '14/01/2027' : '', tinh_trang: '', tong_tien: '620.000',
        bang_chu: 'Sáu trăm hai mươi nghìn đồng', ghi_chu: '', nguoi_lap: 'Trần Thị Bình', nguoi_ghi_so: 'Trần Thị Bình',
      },
      lines: SAMPLE_LINES.map((l, i) => ({ ...l, don_gia: i ? '320.000' : '150.000', thanh_tien: i ? '320.000' : '300.000' })),
    },
  };
}

// ---------------------------------------------------------------- phiếu quỹ

const CASH_VARS: [string, string][] = [
  ['so_phieu', 'Số phiếu'], ['ngay', 'Ngày phiếu'], ['ngay_hach_toan', 'Ngày hạch toán'], ['nguoi_nop_nhan', 'Người nộp / nhận tiền'], ['doi_tac', 'Đối tượng'],
  ['dia_chi', 'Địa chỉ'], ['ly_do', 'Lý do'], ['so_tien', 'Số tiền'], ['bang_chu', 'Số tiền bằng chữ'], ['tk_no', 'TK Nợ'], ['tk_co', 'TK Có'], ['quy', 'Quỹ'],
  ['quy_nhan', 'Quỹ nhận'], ['so_giao_dich', 'Số giao dịch ngân hàng'], ['kem_theo', 'Số chứng từ kèm theo'], ['nguoi_lap', 'Người lập'],
];

function cashSpec(type: 'CASH_RECEIPT' | 'CASH_PAYMENT' | 'CASH_TRANSFER'): DocSpec {
  const receipt = type === 'CASH_RECEIPT';
  const transfer = type === 'CASH_TRANSFER';
  const label = receipt ? 'Phiếu thu' : transfer ? 'Phiếu chuyển quỹ' : 'Phiếu chi';
  const who = receipt ? 'Người nộp tiền' : 'Người nhận tiền';
  const info: [string, string, ('full' | 'hide')?][] = transfer
    ? [['Từ quỹ', '**{quy}**'], ['Đến quỹ', '**{quy_nhan}**']]
    : [[`Họ tên ${who.toLowerCase()}`, '**{nguoi_nop_nhan}**'], ['Địa chỉ', '{dia_chi}']];
  return {
    type, label, paper: 'A4', vars: CASH_VARS, columns: [], totals: [],
    layout: layout('serif', [
      company(transfer ? '' : `**Mẫu số ${receipt ? '01-TT' : '02-TT'}**`),
      title(label.toUpperCase()),
      text('number', 'Số và ngày', 'Ngày {ngay} — Số: **{so_phieu}**', { align: 'center' }),
      text('accounts', 'Định khoản', 'Nợ: {tk_no} — Có: {tk_co}', { align: 'center', hide_empty: true }),
      fields(1, [
        ...info, [receipt ? 'Lý do nộp' : transfer ? 'Lý do' : 'Lý do chi', '{ly_do}'], ['Số tiền', '**{so_tien} đồng** (Viết bằng chữ: {bang_chu})'],
        ['Kèm theo', '{kem_theo} chứng từ gốc'],
      ]),
      sign([['Giám đốc'], ['Kế toán trưởng'], ['Thủ quỹ'], ['Người lập phiếu', '{nguoi_lap}'], ...(transfer ? [] : [[who] as [string]])]),
    ]),
    sample: {
      title: 'PT270100001',
      vars: {
        so_phieu: receipt ? 'PT270100001' : transfer ? 'CQ270100001' : 'PC270100001', ngay: '15/01/2027', ngay_hach_toan: '15/01/2027',
        nguoi_nop_nhan: 'Nguyễn Văn An', doi_tac: 'Nguyễn Văn An', dia_chi: '12 Lê Lợi, Quận 1, TP. Hồ Chí Minh',
        ly_do: receipt ? 'Thu tiền đơn DH270100001' : transfer ? 'Nộp tiền mặt vào ngân hàng' : 'Trả tiền nhà cung cấp', so_tien: '673.600',
        bang_chu: 'Sáu trăm bảy mươi ba nghìn sáu trăm đồng', tk_no: '1111', tk_co: '131', quy: 'Tiền mặt', quy_nhan: transfer ? 'Vietcombank' : '', so_giao_dich: '',
        kem_theo: '1', nguoi_lap: 'Trần Thị Bình',
      },
      lines: [],
    },
  };
}

// ---------------------------------------------------------------- danh mục

export const DOC_SPECS: DocSpec[] = [
  {
    type: 'SALES_ORDER', label: 'Đơn bán hàng', paper: 'A4', vars: SO_VARS, columns: SALE_COLS, totals: SO_TOTALS, sample: SO_SAMPLE,
    layout: layout('sans', [
      company(), title('ĐƠN BÁN HÀNG', 18), text('number', 'Số và ngày', 'Số: **{so_phieu}** — {ngay}', { align: 'center' }),
      fields(2, [
        ['Khách hàng', '**{khach_hang}** ({ma_khach})'], ['MST', '{mst_khach}', 'hide'], ['Người nhận', '{nguoi_nhan} — {sdt_nhan}'], ['NV phụ trách', '{nhan_vien}'],
        ['Địa chỉ giao', '{dia_chi_giao}', 'full'],
      ]),
      lines(SALE_COLS, SALE_TABLE), totals(SO_TOTALS, SO_SHOWN, 'tong_tien'), text('note', 'Ghi chú', 'Ghi chú: {ghi_chu}', { hide_empty: true }),
      sign([['Người lập', '{nguoi_lap}'], ['Khách hàng']]),
    ]),
  },
  {
    type: 'DELIVERY_NOTE', label: 'Phiếu giao hàng', paper: 'A5', vars: SO_VARS, columns: SALE_COLS, totals: SO_TOTALS, sample: SO_SAMPLE,
    layout: layout('sans', [
      company(), title('PHIẾU GIAO HÀNG', 18), text('number', 'Số và ngày', 'Số: **{so_phieu}** — {ngay}', { align: 'center' }),
      fields(2, [
        ['Người nhận', '**{nguoi_nhan}**'], ['Điện thoại', '**{sdt_nhan}**'], ['Địa chỉ', '{dia_chi_giao}', 'full'], ['ĐVVC', '{dvvc}'], ['Mã vận đơn', '{ma_van_don}'],
      ]),
      text('cod', 'Thu hộ (COD)', 'Thu hộ (COD): **{thu_ho}**', { size: 16 }),
      lines(SALE_COLS, ['stt', 'sku', 'ten_hang', 'dvt', 'so_luong']), text('note', 'Ghi chú', 'Ghi chú: {ghi_chu}', { hide_empty: true }),
      sign([['Người giao'], ['Người nhận']], 14),
    ], { font_size: 12, margin: 8, orientation: 'landscape' }),
  },
  {
    type: 'SALES_BILL', label: 'Bill bán hàng', paper: 'K80', vars: SO_VARS, columns: SALE_COLS, totals: SO_TOTALS, sample: SO_SAMPLE,
    layout: layout('sans', [
      { ...company(), show_logo: false }, title('HOÁ ĐƠN BÁN HÀNG', 16), text('number', 'Số và ngày', '{so_phieu} — {ngay}', { align: 'center' }),
      fields(1, [['KH', '{khach_hang} — {sdt_nhan}']]), { id: 'line1', name: 'Đường kẻ', type: 'divider', visible: true },
      lines(SALE_COLS, SALE_TABLE, 'bill'), { id: 'line2', name: 'Đường kẻ', type: 'divider', visible: true }, totals(SO_TOTALS, SO_SHOWN, 'tong_tien'),
      text('thanks', 'Lời cảm ơn', 'Cảm ơn quý khách!', { align: 'center' }),
    ], { font_size: 12, margin: 3 }),
  },
  {
    type: 'PURCHASE_ORDER', label: 'Đơn mua hàng', paper: 'A4', vars: PO_VARS, columns: SALE_COLS, totals: PO_TOTALS,
    layout: layout('sans', [
      company(), title('ĐƠN MUA HÀNG'), text('number', 'Số và ngày', 'Số: **{so_phieu}** — Ngày {ngay}', { align: 'center' }),
      fields(2, [
        ['Nhà cung cấp', '**{nha_cung_cap}** ({ma_ncc})'], ['MST', '{mst_ncc}'], ['Địa chỉ', '{dia_chi_ncc}'], ['Điện thoại', '{sdt_ncc}'], ['Kho nhận', '{kho}'],
        ['Ngày dự kiến nhận', '{ngay_du_kien}'], ['Điều khoản thanh toán', '{dieu_khoan}', 'full'],
      ]),
      lines(SALE_COLS, SALE_TABLE), totals(PO_TOTALS, allKeys(PO_TOTALS), 'tong_tien'), text('note', 'Ghi chú', 'Ghi chú: {ghi_chu}', { hide_empty: true }),
      sign([['Người lập', '{nguoi_lap}'], ['Người duyệt', '{nguoi_duyet}'], ['Nhà cung cấp']]),
    ]),
    sample: {
      title: 'DMH270100001',
      vars: {
        so_phieu: 'DMH270100001', ngay: '15/01/2027', ngay_du_kien: '20/01/2027', nha_cung_cap: 'Công ty TNHH Minh Long', ma_ncc: 'NCC0003', mst_ncc: '0309876543',
        dia_chi_ncc: '45 Trần Phú, Hà Nội', sdt_ncc: '0241234567', kho: 'Kho chính', nguoi_mua: 'Lê Văn Cường', dieu_khoan: 'Thanh toán trong 30 ngày', tam_tinh: '590.000',
        chiet_khau_don: '0', thue: '53.600', tong_tien: '643.600', ghi_chu: '', nguoi_lap: 'Lê Văn Cường', nguoi_duyet: 'Phạm Thị Dung',
      },
      lines: SAMPLE_LINES,
    },
  },
  stockSpec(true), stockSpec(false), cashSpec('CASH_RECEIPT'), cashSpec('CASH_PAYMENT'), cashSpec('CASH_TRANSFER'),
];

export const specOf = (type: DocType) => DOC_SPECS.find((s) => s.type === type)!;
