import { App, Button, Upload } from 'antd';
import { UploadSimple } from '@phosphor-icons/react';
import { api, problemOf } from '@/api/client';

export interface UploadedFile {
  id: number;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  url: string;
  /** Ảnh: bản thu nhỏ 200px (WebP). */
  thumb_url: string | null;
}

const MAX_BYTES = 10 * 1024 * 1024;
export const ACCEPT = '.jpg,.jpeg,.png,.webp,.pdf,.xlsx,.docx';

/** Nút tải file lên (≤ 10 MB, máy chủ quét virus) — trả về thông tin file đã lưu. */
export default function FileUpload({ onUploaded, accept = ACCEPT, label = 'Tải file lên', purpose }: {
  onUploaded: (f: UploadedFile) => void;
  /** `product`: ảnh sản phẩm, máy chủ chuyển WebP, xoá EXIF, tạo bản thu nhỏ 200 / 600px. */
  purpose?: 'product';
  accept?: string;
  label?: string;
}) {
  const { message } = App.useApp();
  return (
    <Upload
      accept={accept}
      showUploadList={false}
      beforeUpload={(file) => {
        if (file.size > MAX_BYTES) {
          message.error('File vượt quá 10 MB');
          return Upload.LIST_IGNORE;
        }
        return true;
      }}
      customRequest={async ({ file, onSuccess, onError }) => {
        const fd = new FormData();
        fd.append('file', file as Blob);
        try {
          const r = await api.post<UploadedFile>('/files', fd, { timeout: 120_000, params: purpose ? { purpose } : undefined });
          onUploaded(r.data);
          onSuccess?.(r.data);
        } catch (e) {
          message.error(problemOf(e).title);
          onError?.(e as Error);
        }
      }}
    >
      <Button icon={<UploadSimple />}>{label}</Button>
    </Upload>
  );
}
