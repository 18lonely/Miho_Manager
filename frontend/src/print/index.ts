import { api, problemOf } from '@/api/client';
import type { CompanyInfo } from '@/api/hooks';
import { specOf, type DocType } from './catalog';
import {
  cashVoucherData, purchaseOrderData, salesOrderData, stockDocData, type CashVoucherDoc, type PurchaseOrderDoc, type SalesOrderDoc, type StockDoc,
} from './data';
import type { Layout, PaperSize, PrintData } from './layout';
import { renderDocument } from './render';

/** In chứng từ bằng mẫu mặc định của loại phiếu (chưa đặt mẫu nào thì dùng mẫu gốc) qua hộp thoại in của trình duyệt. */
export async function printDocument(type: DocType, data: PrintData): Promise<void> {
  // Mở cửa sổ ngay trong lúc bấm nút, sau khi chờ API thì trình duyệt coi là popup tự bật và chặn.
  const w = window.open('', '_blank');
  if (!w) throw new Error('Trình duyệt đang chặn cửa sổ in, hãy cho phép mở cửa sổ mới rồi thử lại');
  try {
    const [template, company] = await Promise.all([
      api.get<{ paper_size: PaperSize; layout: Layout } | null>('/print-templates/active', { params: { doc_type: type } }).then((r) => r.data),
      api.get<CompanyInfo>('/settings/company').then((r) => r.data),
    ]);
    const spec = specOf(type);
    w.document.write(renderDocument(template?.layout ?? spec.layout, template?.paper_size ?? spec.paper, data, company, true));
    w.document.close();
  } catch (e) {
    w.close();
    throw e;
  }
}

/** Chứng từ mới nhất của loại phiếu để xem trước bằng dữ liệu thật; null khi chưa có. `reasonName` tra tên lý do của phiếu kho. */
export async function latestDocument(type: DocType, reasonName: (id: number | null, docType: string) => string): Promise<PrintData | null> {
  const first = async <T>(url: string, params: Record<string, string>): Promise<T | null> => {
    const id = (await api.get<{ items: { id: number }[] }>(url, { params: { ...params, page_size: 1 } })).data.items[0]?.id;
    return id ? (await api.get<T>(`${url}/${id}`)).data : null;
  };
  switch (type) {
    case 'SALES_ORDER':
    case 'DELIVERY_NOTE':
    case 'SALES_BILL': {
      const d = await first<SalesOrderDoc>('/sales-orders', {});
      return d && salesOrderData(d);
    }
    case 'PURCHASE_ORDER': {
      const d = await first<PurchaseOrderDoc>('/purchase-orders', {});
      return d && purchaseOrderData(d);
    }
    case 'STOCK_RECEIPT':
    case 'STOCK_ISSUE': {
      const d = await first<StockDoc & { reason_id: number | null; doc_type: string }>('/stock-documents', { kind: type === 'STOCK_RECEIPT' ? 'receipt' : 'issue' });
      return d && stockDocData(d, reasonName(d.reason_id, d.doc_type));
    }
    default: {
      const d = await first<CashVoucherDoc>('/cash-vouchers', { voucher_type: type.replace('CASH_', '') });
      return d && cashVoucherData(d);
    }
  }
}

export * from './core';
export { cashVoucherData, purchaseOrderData, salesOrderData, stockDocData } from './data';

/** Câu báo lỗi khi in: lỗi API hoặc trình duyệt chặn cửa sổ. */
export const printError = (e: unknown) => (e instanceof Error && !('isAxiosError' in e) ? e.message : problemOf(e).title);
