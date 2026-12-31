import { useCallback, useState, type ClipboardEvent } from 'react';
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

/** Nút tải file lên (≤ 10 MB, máy chủ quét virus) — hỗ trợ dán ảnh/file trực tiếp từ clipboard (Ctrl+V). */
export default function FileUpload({
  onUploaded,
  accept = ACCEPT,
  label = 'Tải file lên',
  purpose,
  pasteZone = false,
  disabled = false,
  loading = false,
}: {
  onUploaded: (f: UploadedFile) => void;
  /** `product`: ảnh sản phẩm, máy chủ chuyển WebP, xoá EXIF, tạo bản thu nhỏ 200 / 600px. */
  purpose?: 'product';
  accept?: string;
  label?: string;
  /** Hiện khung viền nét đứt gợi ý dán trực tiếp ảnh/chứng từ từ clipboard (Ctrl+V). */
  pasteZone?: boolean;
  /** Khoá thao tác chọn file và dán Ctrl+V. */
  disabled?: boolean;
  /** Hiển thị trạng thái đang xử lý từ bên ngoài (vd đang gắn file vào chứng từ). */
  loading?: boolean;
}) {
  const { message } = App.useApp();
  const [uploading, setUploading] = useState(false);
  const busy = uploading || loading;
  const locked = busy || disabled;

  const uploadBlob = useCallback(
    async (file: File | Blob) => {
      if (file.size > MAX_BYTES) {
        message.error('File vượt quá 10 MB');
        return null;
      }
      const fd = new FormData();
      fd.append('file', file);
      const r = await api.post<UploadedFile>('/files', fd, {
        timeout: 120_000,
        params: purpose ? { purpose } : undefined,
      });
      onUploaded(r.data);
      return r.data;
    },
    [message, onUploaded, purpose],
  );

  const handlePaste = useCallback(
    async (e: ClipboardEvent<HTMLDivElement>) => {
      if (locked) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.kind !== 'file') continue;
        const file = item.getAsFile();
        if (!file) continue;
        e.preventDefault();
        setUploading(true);
        try {
          const uploaded = await uploadBlob(file);
          if (uploaded) message.success(`Đã dán và tải lên: ${uploaded.original_name}`);
        } catch (err) {
          message.error(problemOf(err).title);
        } finally {
          setUploading(false);
        }
        return;
      }
    },
    [locked, message, uploadBlob],
  );

  const uploadControl = (
    <Upload
      accept={accept}
      showUploadList={false}
      disabled={locked}
      beforeUpload={(file) => {
        if (locked) return Upload.LIST_IGNORE;
        if (file.size > MAX_BYTES) {
          message.error('File vượt quá 10 MB');
          return Upload.LIST_IGNORE;
        }
        return true;
      }}
      customRequest={async ({ file, onSuccess, onError }) => {
        setUploading(true);
        try {
          const data = await uploadBlob(file as Blob);
          if (data) onSuccess?.(data);
        } catch (e) {
          message.error(problemOf(e).title);
          onError?.(e as Error);
        } finally {
          setUploading(false);
        }
      }}
    >
      <Button icon={<UploadSimple />} loading={busy} disabled={disabled}>{label}</Button>
    </Upload>
  );

  if (pasteZone) {
    return (
      <div
        className={locked ? 'miho-upload-paste-zone miho-upload-paste-zone--busy' : 'miho-upload-paste-zone'}
        tabIndex={locked ? -1 : 0}
        aria-busy={busy}
        onPaste={handlePaste}
      >
        <div>{uploadControl}</div>
        <span className="miho-upload-paste-hint">Nhấn Ctrl+V tại đây để dán nhanh ảnh chứng từ từ clipboard (≤ 10 MB)</span>
      </div>
    );
  }

  return <div onPaste={handlePaste}>{uploadControl}</div>;
}
