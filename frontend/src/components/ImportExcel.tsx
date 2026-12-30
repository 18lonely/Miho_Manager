import { useMemo, useState } from 'react';
import { Alert, App, Button, DatePicker, Input, Modal, Popconfirm, Space, Switch, Table, Typography, Upload } from 'antd';
import { DownloadSimple, FileXls, UploadSimple } from '@phosphor-icons/react';
import { useMutation } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import { api, newKey, problemOf } from '@/api/client';
import { LookupSelect, RefSelect } from '@/components/common';

export type ImportKind = 'customer' | 'supplier' | 'product' | 'stock_receipt' | 'debt_receivable' | 'debt_payable'
  | 'price_list';

export interface ImportResult {
  columns: { key: string; title: string }[];
  rows: { row: number; values: string[]; errors: string[] }[];
  records: number;
  error_rows: number;
  created: number;
  /** Phiếu nhập đã tạo và ghi sổ (import tồn kho). */
  document: { id: number; code: string } | null;
}
type Preview = ImportResult;

/** Thông tin phiếu nhập của import tồn kho. */
interface StockHead {
  warehouse_id: number | null;
  reason_id: number | null;
  doc_date: Dayjs | null;
  note: string;
}

const NOUN: Record<ImportKind, string> = {
  customer: 'khách hàng', supplier: 'nhà cung cấp', product: 'sản phẩm', stock_receipt: 'dòng tồn kho',
  debt_receivable: 'dòng số dư phải thu đầu kỳ', debt_payable: 'dòng số dư phải trả đầu kỳ', price_list: 'dòng giá',
};
const MAX_BYTES = 10 * 1024 * 1024;

/**
 * Nút Import Excel: tải file mẫu → chọn file (máy chủ kiểm tra, báo lỗi từng dòng, chưa ghi) → xác nhận ghi.
 * Danh mục chỉ thêm mới; tồn kho tạo và ghi sổ một phiếu nhập khác; bảng giá thêm / thay giá trong bảng giá `priceListId`.
 * Còn dòng lỗi thì không ghi dòng nào.
 */
export default function ImportExcel({ kind, onDone, label = 'Import Excel', priceListId }: {
  kind: ImportKind;
  onDone: (result: ImportResult) => void;
  label?: string;
  /** Bảng giá nhận dòng giá (import bảng giá). */
  priceListId?: number;
}) {
  const { message } = App.useApp();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [onlyErrors, setOnlyErrors] = useState(false);
  const [head, setHead] = useState<StockHead>({ warehouse_id: null, reason_id: null, doc_date: dayjs(), note: '' });
  const noun = NOUN[kind];
  const stock = kind === 'stock_receipt';
  const debt = kind === 'debt_receivable' || kind === 'debt_payable';
  const prices = kind === 'price_list';
  // Client chỉ tự gắn Idempotency-Key cho POST JSON: ghi import (multipart, có thể chạy lâu) dùng một khoá cho mỗi lần
  // chọn file, nên bấm lại sau khi hết thời gian chờ không ghi lần hai (API trả lại kết quả lần đầu).
  const commitKey = useMemo(() => newKey(), [file]);

  const post = async (step: 'validate' | 'commit', f: File) => {
    const fd = new FormData();
    fd.append('file', f);
    const params = step !== 'commit' ? undefined
      : stock
        ? {
          warehouse_id: head.warehouse_id,
          reason_id: head.reason_id,
          doc_date: head.doc_date?.format('YYYY-MM-DD'),
          note: head.note.trim() || undefined,
        }
        : prices ? { price_list_id: priceListId } : undefined;
    const headers = step === 'commit' ? { 'Idempotency-Key': commitKey } : undefined;
    return (await api.post<Preview>(`/imports/${kind}/${step}`, fd, { timeout: 300_000, params, headers })).data;
  };

  const check = useMutation({
    mutationFn: (f: File) => post('validate', f),
    onSuccess: (p) => {
      setPreview(p);
      setOnlyErrors(p.error_rows > 0);
    },
    onError: (e) => {
      setFile(null);
      const p = problemOf(e);
      message.error(p.errors?.file?.[0] ?? p.title);
    },
  });

  const commit = useMutation({
    mutationFn: () => post('commit', file!),
    onSuccess: (p) => {
      message.success(p.document
        ? `Đã ghi sổ phiếu nhập ${p.document.code} (${p.created} dòng)`
        : prices ? `Đã cập nhật ${p.created} ${noun}` : `Đã thêm ${p.created} ${noun}`);
      close();
      onDone(p);
    },
    onError: (e) => {
      const p = problemOf(e);
      message.error(Object.values(p.errors ?? {})[0]?.[0] ?? p.title);
    },
  });

  const template = useMutation({
    mutationFn: async () => {
      const res = await api.get<Blob>(`/imports/${kind}/template`, { responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `mau-import-${kind}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    },
    onError: (e) => void message.error(problemOf(e).title),
  });

  const close = () => {
    setOpen(false);
    setFile(null);
    setPreview(null);
  };

  const rows = preview ? (onlyErrors ? preview.rows.filter((r) => r.errors.length > 0) : preview.rows) : [];
  const ok = preview && preview.error_rows === 0 && preview.records > 0
    && (!stock || (head.warehouse_id != null && head.reason_id != null));

  const commitButton = (
    <Button type="primary" disabled={!ok} loading={commit.isPending} onClick={stock ? undefined : () => commit.mutate()}>
      {preview && ok ? (stock ? `Ghi sổ phiếu nhập (${preview.records} dòng)` : `Ghi ${preview.records} ${noun}`) : 'Ghi dữ liệu'}
    </Button>
  );

  return (
    <>
      <Button icon={<FileXls />} onClick={() => setOpen(true)}>{label}</Button>
      <Modal
        open={open}
        title={stock ? 'Import tồn kho từ Excel (phiếu nhập khác)'
          : debt ? `Import số dư công nợ ${kind === 'debt_receivable' ? 'phải thu' : 'phải trả'} đầu kỳ từ Excel`
            : `Import ${noun} từ Excel`}
        width={1100}
        onCancel={close}
        maskClosable={false}
        footer={(
          <Space>
            <Button onClick={close}>Đóng</Button>
            {stock && ok ? (
              <Popconfirm title="Tạo và ghi sổ phiếu nhập? Sau khi ghi sổ chỉ huỷ được bằng phiếu đảo." okText="Ghi sổ"
                cancelText="Không" onConfirm={() => commit.mutate()}>
                {commitButton}
              </Popconfirm>
            ) : commitButton}
          </Space>
        )}
      >
        <Space direction="vertical" className="miho-w-full">
          <Typography.Text type="secondary">
            Tải file mẫu, nhập dữ liệu ở sheet đầu tiên (xem ghi chú từng cột ở sheet Hướng dẫn), rồi chọn file để xem trước.
            {stock
              ? ' Mỗi dòng là một dòng phiếu nhập (SKU đã có, số lượng, đơn giá nhập, lô / hạn dùng, serial). Xác nhận sẽ tạo'
                + ' và ghi sổ một phiếu nhập khác vào kho đã chọn; dùng để nhập tồn đầu. Còn dòng lỗi thì không ghi dòng nào.'
              : debt
                ? ' Mỗi dòng là một số dư đầu kỳ của một đối tác đã có (tra theo mã hoặc SĐT); một đối tác được nhiều dòng.'
                  + ' Import luôn thêm dòng mới, không thay số dư đã nhập: import lại cùng file sẽ ghi trùng. Còn dòng lỗi thì không ghi dòng nào.'
                : prices
                  ? ' Mỗi dòng là giá chưa VAT của một SKU × ĐVT. SKU × ĐVT đã có trong bảng giá được thay giá mới, chưa có thì'
                    + ' thêm dòng, các dòng giá khác giữ nguyên. Thay đổi chưa lưu trên form bảng giá sẽ bị bỏ khi import xong.'
                    + ' Còn dòng lỗi thì không ghi dòng nào.'
                  : kind === 'product'
                    ? ' Import chỉ thêm mới: mã SP / SKU / barcode đã có trong hệ thống sẽ báo lỗi; còn dòng lỗi thì không ghi dòng nào.'
                    : ' Import chỉ thêm mới: mã / SĐT đã có trong hệ thống sẽ báo lỗi; còn dòng lỗi thì không ghi dòng nào.'}
            {kind === 'product' && ' Mỗi dòng là một SKU; các dòng cùng mã SP (để trống mã thì cùng tên SP) là các biến thể của một sản phẩm.'}
          </Typography.Text>
          {stock && (
            <Space wrap>
              <RefSelect catalog="warehouses" placeholder="Kho nhập" className="miho-w-200" value={head.warehouse_id}
                onChange={(v) => setHead((h) => ({ ...h, warehouse_id: v as number | null }))} />
              <LookupSelect type="STOCK_IN_REASON" placeholder="Lý do nhập" className="miho-w-200" value={head.reason_id}
                onChange={(v) => setHead((h) => ({ ...h, reason_id: v as number | null }))} />
              <DatePicker format="DD/MM/YYYY" placeholder="Ngày chứng từ" value={head.doc_date} allowClear={false}
                disabledDate={(d) => d.isAfter(dayjs(), 'day')}
                onChange={(d) => setHead((h) => ({ ...h, doc_date: d }))} />
              <Input placeholder="Ghi chú phiếu" className="miho-w-300" value={head.note} maxLength={500}
                onChange={(e) => setHead((h) => ({ ...h, note: e.target.value }))} />
            </Space>
          )}
          <Space>
            <Button icon={<DownloadSimple />} loading={template.isPending} onClick={() => template.mutate()}>Tải file mẫu</Button>
            <Upload
              accept=".xlsx"
              showUploadList={false}
              beforeUpload={(f) => {
                if (f.size > MAX_BYTES) {
                  message.error('File vượt quá 10 MB');
                } else {
                  setFile(f);
                  setPreview(null);
                  check.mutate(f);
                }
                return false;
              }}
            >
              <Button icon={<UploadSimple />} loading={check.isPending}>{file ? 'Chọn file khác' : 'Chọn file Excel'}</Button>
            </Upload>
            {file && <Typography.Text>{file.name}</Typography.Text>}
          </Space>
          {preview && (
            <>
              {preview.error_rows > 0 ? (
                <Alert type="error" showIcon
                  message={`${preview.error_rows} / ${preview.rows.length} dòng có lỗi. Sửa file rồi chọn lại để xem trước.`} />
              ) : (
                <Alert type="success" showIcon
                  message={`${preview.rows.length} dòng hợp lệ, sẽ ${prices ? 'ghi' : 'thêm'} ${preview.records} ${noun}.`} />
              )}
              <Space>
                <Switch size="small" checked={onlyErrors} onChange={setOnlyErrors} />
                <span>Chỉ hiện dòng lỗi</span>
              </Space>
              <Table
                size="small"
                rowKey="row"
                dataSource={rows}
                scroll={{ x: 'max-content', y: 420 }}
                pagination={{ pageSize: 100, showSizeChanger: false, hideOnSinglePage: true }}
                columns={[
                  { title: 'Dòng', dataIndex: 'row', width: 64, fixed: 'left' },
                  {
                    title: 'Lỗi', dataIndex: 'errors', width: 320, fixed: 'left',
                    render: (errs: string[]) => errs.length === 0
                      ? <Typography.Text type="success">Hợp lệ</Typography.Text>
                      : <Typography.Text type="danger">{errs.join('; ')}</Typography.Text>,
                  },
                  ...preview.columns.map((c, i) => ({
                    title: c.title,
                    key: c.key,
                    render: (_: unknown, r: Preview['rows'][number]) => r.values[i],
                  })),
                ]}
              />
            </>
          )}
        </Space>
      </Modal>
    </>
  );
}
