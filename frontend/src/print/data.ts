import dayjs from 'dayjs';
import { fmtNumber } from '@/components/common';
import type { PrintData } from './layout';

/** Chuyển chi tiết chứng từ (đúng cấu trúc API trả về) thành dữ liệu in đã định dạng. */

type Num = string | number;
const day = (d?: string | null) => (d ? dayjs(d).format('DD/MM/YYYY') : '');
const txt = (v?: string | number | null) => String(v ?? '');
const notes = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join('\n');

interface SaleLine {
  sku: string; variant_name: string; unit_name: string; qty: Num; unit_price: Num; discount_amount: Num; tax_rate: Num; tax_amount: Num; line_total: Num;
  note: string | null;
}

const saleLine = (l: SaleLine, i: number, orderDiscount: Num, name = l.variant_name): Record<string, string> => ({
  stt: txt(i + 1), sku: l.sku, ten_hang: name, chi_tiet: l.note ?? '', dvt: l.unit_name, so_luong: fmtNumber(l.qty), don_gia: fmtNumber(l.unit_price),
  chiet_khau: fmtNumber(Number(l.discount_amount) + Number(orderDiscount)), thue_suat: `${fmtNumber(Number(l.tax_rate) * 100)}%`,
  tien_thue: fmtNumber(l.tax_amount), thanh_tien: fmtNumber(l.line_total),
});

export interface SalesOrderDoc {
  code: string; order_date: string; expected_delivery_date: string | null; customer_name: string; customer_code: string; customer_tax_code: string | null;
  receiver_name: string; shipping_phone: string; shipping_address: string; salesperson_name: string | null; channel_name: string; warehouse_name: string;
  carrier_name: string | null; tracking_no: string | null; collection_method: string; cod_amount: Num; subtotal: Num; order_discount_amount: Num; vat_amount: Num;
  shipping_fee: Num; total_amount: Num; paid_amount: Num; note: string | null; created_by_name: string | null;
  lines: (SaleLine & { order_discount_alloc: Num; stock_status: string })[];
}

export const salesOrderData = (d: SalesOrderDoc): PrintData => ({
  title: d.code,
  vars: {
    so_phieu: d.code, ngay: dayjs(d.order_date).format('DD/MM/YYYY HH:mm'), ngay_hen_giao: day(d.expected_delivery_date), khach_hang: d.customer_name,
    ma_khach: d.customer_code, mst_khach: txt(d.customer_tax_code), nguoi_nhan: d.receiver_name, sdt_nhan: d.shipping_phone, dia_chi_giao: d.shipping_address,
    nhan_vien: txt(d.salesperson_name), kenh_ban: d.channel_name, kho: d.warehouse_name, dvvc: txt(d.carrier_name), ma_van_don: txt(d.tracking_no),
    thu_ho: d.collection_method === 'COD' ? fmtNumber(d.cod_amount) : '0', tam_tinh: fmtNumber(d.subtotal), chiet_khau_don: fmtNumber(d.order_discount_amount),
    thue: fmtNumber(d.vat_amount), phi_ship: fmtNumber(d.shipping_fee), tong_tien: fmtNumber(d.total_amount), da_thu: fmtNumber(d.paid_amount),
    con_lai: fmtNumber(Number(d.total_amount) - Number(d.paid_amount)), ghi_chu: txt(d.note), nguoi_lap: txt(d.created_by_name),
  },
  lines: d.lines.map((l, i) => saleLine(l, i, l.order_discount_alloc, l.stock_status === 'DEFECTIVE' ? `${l.variant_name} (hàng thanh lý)` : l.variant_name)),
});

export interface PurchaseOrderDoc {
  code: string; order_date: string; expected_date: string | null; supplier_name: string; supplier_code: string; supplier_tax_code: string | null;
  supplier_address: string | null; supplier_phone: string | null; warehouse_name: string; buyer_name: string | null; payment_terms: string | null; subtotal: Num;
  discount_amount: Num; vat_amount: Num; total_amount: Num; note: string | null; created_by_name: string | null; approved_by_name: string | null;
  lines: (SaleLine & { order_discount_amount: Num })[];
}

export const purchaseOrderData = (d: PurchaseOrderDoc): PrintData => ({
  title: d.code,
  vars: {
    so_phieu: d.code, ngay: day(d.order_date), ngay_du_kien: day(d.expected_date), nha_cung_cap: d.supplier_name, ma_ncc: d.supplier_code,
    mst_ncc: txt(d.supplier_tax_code), dia_chi_ncc: txt(d.supplier_address), sdt_ncc: txt(d.supplier_phone), kho: d.warehouse_name, nguoi_mua: txt(d.buyer_name),
    dieu_khoan: txt(d.payment_terms), tam_tinh: fmtNumber(d.subtotal), chiet_khau_don: fmtNumber(d.discount_amount), thue: fmtNumber(d.vat_amount),
    tong_tien: fmtNumber(d.total_amount), ghi_chu: txt(d.note), nguoi_lap: txt(d.created_by_name), nguoi_duyet: txt(d.approved_by_name),
  },
  lines: d.lines.map((l, i) => saleLine(l, i, l.order_discount_amount)),
});

export interface StockDoc {
  code: string; kind: 'receipt' | 'issue'; doc_date: string; status: string; partner_name: string | null; warehouse_name: string; note: string | null;
  supplier_invoice_no: string | null; supplier_invoice_date: string | null; reversal_of_code: string | null; reversed_by_code: string | null; total_value: Num | null;
  total_in_words: string | null; created_by_name: string | null; posted_by_name: string | null;
  lines: {
    sku: string; variant_name: string; unit_name: string; qty: Num; unit_price: Num | null; total_cost: Num | null; lot_no: string | null; exp_date: string | null;
    serial_nos: string[] | null; stock_status: string; note: string | null;
  }[];
}

/** Giá trị để trống khi người in không được xem (API trả null). `reason`: tên lý do nhập / xuất. */
export const stockDocData = (d: StockDoc, reason: string): PrintData => ({
  title: d.code,
  vars: {
    so_phieu: d.code, ngay: day(d.doc_date), doi_tac: txt(d.partner_name), ly_do: reason, kho: d.warehouse_name, so_hoa_don: txt(d.supplier_invoice_no),
    ngay_hoa_don: day(d.supplier_invoice_date),
    tinh_trang: notes(
      d.reversal_of_code && `Phiếu đảo, huỷ phiếu ${d.reversal_of_code}`,
      (d.status === 'CANCELLED' || d.reversed_by_code) && `Đã huỷ${d.reversed_by_code ? ` bằng phiếu ${d.reversed_by_code}` : ''}`,
    ),
    tong_tien: fmtNumber(d.total_value), bang_chu: txt(d.total_in_words), ghi_chu: txt(d.note), nguoi_lap: txt(d.created_by_name), nguoi_ghi_so: txt(d.posted_by_name),
  },
  lines: d.lines.map((l, i) => {
    // Đơn giá theo ĐVT trên dòng: phiếu nhập lấy giá nhập, phiếu xuất suy từ giá vốn đã chốt.
    const price = d.kind === 'receipt' ? l.unit_price : l.total_cost != null && Number(l.qty) ? Number(l.total_cost) / Number(l.qty) : null;
    return {
      stt: txt(i + 1), sku: l.sku, ten_hang: l.variant_name, dvt: l.unit_name, so_luong: fmtNumber(l.qty),
      don_gia: price == null ? '' : fmtNumber(Math.round(Number(price))), thanh_tien: fmtNumber(l.total_cost),
      chi_tiet: notes(
        l.lot_no && `Lô ${l.lot_no}${l.exp_date ? ` · HSD ${day(l.exp_date)}` : ''}`, l.serial_nos?.length ? `Serial: ${l.serial_nos.join(', ')}` : null,
        l.stock_status === 'DEFECTIVE' && 'Hàng lỗi', l.note,
      ),
    };
  }),
});

export interface CashVoucherDoc {
  code: string; voucher_type: 'RECEIPT' | 'PAYMENT' | 'TRANSFER'; doc_date: string; posting_date: string; payer_receiver_name: string | null;
  payer_receiver_address: string | null; partner_name: string | null; employee_name: string | null; reason: string; amount: Num; amount_in_words: string | null;
  debit_account_code: string | null; credit_account_code: string | null; cash_account_name: string; to_cash_account_name: string | null;
  bank_reference: string | null; attached_doc_count: number; created_by_name: string | null;
}

export const cashVoucherData = (v: CashVoucherDoc): PrintData => ({
  title: v.code,
  vars: {
    so_phieu: v.code, ngay: day(v.doc_date), ngay_hach_toan: day(v.posting_date), nguoi_nop_nhan: txt(v.payer_receiver_name ?? v.partner_name ?? v.employee_name),
    doi_tac: txt(v.partner_name ?? v.employee_name), dia_chi: txt(v.payer_receiver_address), ly_do: v.reason, so_tien: fmtNumber(v.amount),
    bang_chu: txt(v.amount_in_words), tk_no: txt(v.debit_account_code), tk_co: txt(v.credit_account_code), quy: v.cash_account_name,
    quy_nhan: txt(v.to_cash_account_name), so_giao_dich: txt(v.bank_reference), kem_theo: txt(v.attached_doc_count), nguoi_lap: txt(v.created_by_name),
  },
  lines: [],
});
