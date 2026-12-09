import { useState } from 'react';
import { Alert, App, Button, Modal, Space, Switch, Table, Typography, Upload } from 'antd';
import { DownloadOutlined, FileExcelOutlined, UploadOutlined } from '@ant-design/icons';
import { useMutation } from '@tanstack/react-query';
import { api, problemOf } from '@/api/client';

export type ImportKind = 'customer' | 'supplier' | 'product';

interface Preview {
  columns: { key: string; title: string }[];
  rows: { row: number; values: string[]; errors: string[] }[];
  records: number;
  error_rows: number;
  created: number;
}

const NOUN: Record<ImportKind, string> = { customer: 'khách hàng', supplier: 'nhà cung cấp', product: 'sản phẩm' };
const MAX_BYTES = 10 * 1024 * 1024;

/**
 * Nút Import Excel: tải file mẫu → chọn file (máy chủ kiểm tra, báo lỗi từng dòng, chưa ghi) → xác nhận ghi.
 * Chỉ thêm mới; còn dòng lỗi thì không ghi dòng nào.
 */
export default function ImportExcel({ kind, onDone }: { kind: ImportKind; onDone: () => void }) {
  const { message } = App.useApp();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [onlyErrors, setOnlyErrors] = useState(false);
  const noun = NOUN[kind];

  const post = async (step: 'validate' | 'commit', f: File) => {
    const fd = new FormData();
    fd.append('file', f);
    return (await api.post<Preview>(`/imports/${kind}/${step}`, fd, { timeout: 300_000 })).data;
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
      message.success(`Đã thêm ${p.created} ${noun}`);
      close();
      onDone();
    },
    onError: (e) => message.error(problemOf(e).title),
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
    onError: (e) => message.error(problemOf(e).title),
  });

  const close = () => {
    setOpen(false);
    setFile(null);
    setPreview(null);
  };

  const rows = preview ? (onlyErrors ? preview.rows.filter((r) => r.errors.length > 0) : preview.rows) : [];
  const ok = preview && preview.error_rows === 0 && preview.records > 0;

  return (
    <>
      <Button icon={<FileExcelOutlined />} onClick={() => setOpen(true)}>Import Excel</Button>
      <Modal
        open={open}
        title={`Import ${noun} từ Excel`}
        width={1100}
        onCancel={close}
        maskClosable={false}
        footer={(
          <Space>
            <Button onClick={close}>Đóng</Button>
            <Button type="primary" disabled={!ok} loading={commit.isPending} onClick={() => commit.mutate()}>
              {preview && ok ? `Ghi ${preview.records} ${noun}` : 'Ghi dữ liệu'}
            </Button>
          </Space>
        )}
      >
        <Space direction="vertical" style={{ width: '100%' }}>
          <Typography.Text type="secondary">
            Tải file mẫu, nhập dữ liệu ở sheet đầu tiên (xem ghi chú từng cột ở sheet Hướng dẫn), rồi chọn file để xem trước.
            Import chỉ thêm mới: mã / SĐT / SKU đã có trong hệ thống sẽ báo lỗi; còn dòng lỗi thì không ghi dòng nào.
            {kind === 'product' && ' Mỗi dòng là một SKU; các dòng cùng mã SP (để trống mã thì cùng tên SP) là các biến thể của một sản phẩm.'}
          </Typography.Text>
          <Space>
            <Button icon={<DownloadOutlined />} loading={template.isPending} onClick={() => template.mutate()}>Tải file mẫu</Button>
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
              <Button icon={<UploadOutlined />} loading={check.isPending}>{file ? 'Chọn file khác' : 'Chọn file Excel'}</Button>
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
                  message={`${preview.rows.length} dòng hợp lệ, sẽ thêm ${preview.records} ${noun}.`} />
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
