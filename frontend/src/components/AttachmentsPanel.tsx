import { useCallback, useState } from 'react';
import { Alert, App, Button, Popconfirm, Tooltip } from 'antd';
import {
  ArrowSquareOut,
  FileDoc,
  FilePdf,
  FileText,
  FileXls,
  Paperclip,
  Trash,
} from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, problemOf } from '@/api/client';
import { fmtDateTime } from '@/components/common';
import FileUpload, { type UploadedFile } from '@/components/FileUpload';
import EmptyState from '@/components/ui/EmptyState';
import FormSection from '@/components/ui/FormSection';
import LazyImage from '@/components/ui/LazyImage';

export type AttachmentEntityType =
  | 'SALES_ORDER'
  | 'PURCHASE_ORDER'
  | 'STOCK_DOCUMENT'
  | 'STOCK_TRANSFER'
  | 'RETURN_ORDER'
  | 'LANDED_COST'
  | 'COD_SETTLEMENT'
  | 'CASH_VOUCHER'
  | 'EXPENSE'
  | 'DEBT_RECONCILIATION';

export interface AttachmentItem {
  id: number;
  file_id: number;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  created_by_name: string | null;
  created_at: string;
  url: string;
  thumb_url: string | null;
}

interface AttachmentListResponse {
  items: AttachmentItem[];
  can_edit: boolean;
}

export interface AttachmentsPanelProps {
  entityType: AttachmentEntityType;
  entityId?: number | null;
}

/** Link tải file có hạn 1 giờ: giữ cache ngắn và luôn tải lại khi mở lại popup. */
const ATTACHMENT_STALE_MS = 5 * 60_000;
const ATTACHMENT_GC_MS = 10 * 60_000;

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1).replace('.', ',')} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb >= 10 ? 1 : 2).replace('.', ',')} MB`;
}

function fileIconOf(mimeType: string, originalName: string) {
  const mime = mimeType.toLowerCase();
  const name = originalName.toLowerCase();
  if (mime === 'application/pdf' || name.endsWith('.pdf')) {
    return {
      cls: 'miho-attachment-icon miho-attachment-icon--pdf',
      icon: <FilePdf size={22} weight="duotone" aria-hidden="true" />,
    };
  }
  if (
    mime.includes('spreadsheet') ||
    mime.includes('excel') ||
    name.endsWith('.xlsx') ||
    name.endsWith('.xls')
  ) {
    return {
      cls: 'miho-attachment-icon miho-attachment-icon--excel',
      icon: <FileXls size={22} weight="duotone" aria-hidden="true" />,
    };
  }
  if (
    mime.includes('wordprocessingml') ||
    mime.includes('msword') ||
    name.endsWith('.docx') ||
    name.endsWith('.doc')
  ) {
    return {
      cls: 'miho-attachment-icon miho-attachment-icon--word',
      icon: <FileDoc size={22} weight="duotone" aria-hidden="true" />,
    };
  }
  return {
    cls: 'miho-attachment-icon',
    icon: <FileText size={22} weight="duotone" aria-hidden="true" />,
  };
}

/**
 * Khối quản lý file đính kèm dùng chung cho mọi chứng từ.
 * Đặt ngoài `<Form>` để thao tác thêm/gỡ không làm form chứng từ bị coi là đang sửa dở
 * và hoạt động ở mọi trạng thái theo đúng `can_edit` máy chủ trả về.
 */
export default function AttachmentsPanel({ entityType, entityId }: AttachmentsPanelProps) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const hasId = typeof entityId === 'number' && entityId > 0;
  const queryKey = ['attachments', entityType, entityId ?? 0] as const;
  const [removingId, setRemovingId] = useState<number | null>(null);

  const list = useQuery<AttachmentListResponse>({
    queryKey,
    enabled: hasId,
    staleTime: ATTACHMENT_STALE_MS,
    gcTime: ATTACHMENT_GC_MS,
    refetchOnMount: 'always',
    queryFn: async ({ signal }) => (
      await api.get<AttachmentListResponse>('/attachments', {
        params: { entity_type: entityType, entity_id: entityId },
        signal,
      })
    ).data,
  });

  const attach = useMutation({
    mutationFn: async (fileId: number) => (
      await api.post<AttachmentListResponse>('/attachments', {
        entity_type: entityType,
        entity_id: entityId,
        file_id: fileId,
      })
    ).data,
    onSuccess: (data) => {
      qc.setQueryData(queryKey, data);
      message.success('Đã đính kèm file');
    },
    onError: (e) => void message.error(problemOf(e).title),
  });

  const detach = useMutation({
    mutationFn: async (attachmentId: number) => {
      setRemovingId(attachmentId);
      return (await api.delete<AttachmentListResponse>(`/attachments/${attachmentId}`)).data;
    },
    onSuccess: (data) => {
      qc.setQueryData(queryKey, data);
      message.success('Đã gỡ file đính kèm');
    },
    onError: (e) => void message.error(problemOf(e).title),
    onSettled: () => setRemovingId(null),
  });

  const attachFile = attach.mutate;
  const handleUploaded = useCallback(
    (file: UploadedFile) => {
      if (!hasId) return;
      attachFile(file.id);
    },
    [attachFile, hasId],
  );

  const items = list.data?.items ?? [];
  const canEdit = Boolean(list.data?.can_edit);
  const title = hasId && list.data ? `File đính kèm (${items.length})` : 'File đính kèm';

  return (
    <FormSection
      title={title}
      description={hasId ? 'Hoá đơn, biên bản, ảnh giao nhận và chứng từ liên quan' : undefined}
      icon={<Paperclip weight="duotone" />}
      className="miho-attachments-panel"
    >
      {!hasId ? (
        <p className="miho-attachments-hint">Lưu chứng từ trước rồi mới đính kèm được</p>
      ) : (
        <div className="miho-attachments-body">
          {canEdit && (
            <FileUpload
              pasteZone
              label="Tải file đính kèm"
              loading={attach.isPending}
              disabled={attach.isPending}
              onUploaded={handleUploaded}
            />
          )}

          {list.isLoading ? (
            <div className="miho-attachments-skeleton" aria-busy="true" aria-label="Đang tải danh sách file đính kèm">
              <div className="miho-shimmer miho-attachments-skeleton-row" />
              <div className="miho-shimmer miho-attachments-skeleton-row" />
            </div>
          ) : list.isError ? (
            <Alert
              type="error"
              showIcon
              message="Không tải được danh sách file đính kèm"
              description={problemOf(list.error).title}
              action={
                <Button size="small" onClick={() => void list.refetch()}>
                  Thử lại
                </Button>
              }
            />
          ) : items.length === 0 ? (
            <EmptyState description="Chưa có file đính kèm nào" />
          ) : (
            <ul className="miho-attachments-list">
              {items.map((item) => {
                const iconInfo = item.thumb_url ? null : fileIconOf(item.mime_type, item.original_name);
                const isRemoving = removingId === item.id;
                return (
                  <li key={item.id} className="miho-attachment-item">
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="miho-attachment-preview-link"
                      aria-label={`Mở ${item.original_name}`}
                    >
                      {item.thumb_url ? (
                        <LazyImage
                          src={item.thumb_url}
                          alt={item.original_name}
                          width={44}
                          height={44}
                        />
                      ) : (
                        <span className={iconInfo!.cls}>{iconInfo!.icon}</span>
                      )}
                    </a>

                    <div className="miho-attachment-info">
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="miho-attachment-name"
                        title={item.original_name}
                      >
                        {item.original_name}
                      </a>
                      <div className="miho-attachment-meta tabular-nums">
                        <span>{formatBytes(item.size_bytes)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{item.created_by_name ?? 'Hệ thống'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{fmtDateTime(item.created_at)}</span>
                      </div>
                    </div>

                    <div className="miho-attachment-actions">
                      <Tooltip title="Mở ở tab mới">
                        <Button
                          type="text"
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          icon={<ArrowSquareOut size={16} />}
                          aria-label={`Mở ${item.original_name} ở tab mới`}
                          className="miho-attachment-action-btn"
                        />
                      </Tooltip>

                      {canEdit && (
                        <Popconfirm
                          title="Gỡ file đính kèm này?"
                          description={item.original_name}
                          okText="Gỡ"
                          cancelText="Không"
                          okButtonProps={{ danger: true }}
                          onConfirm={() => detach.mutate(item.id)}
                        >
                          <Tooltip title="Gỡ file đính kèm">
                            <Button
                              type="text"
                              danger
                              icon={<Trash size={16} />}
                              loading={isRemoving}
                              disabled={detach.isPending && !isRemoving}
                              aria-label={`Gỡ ${item.original_name}`}
                              className="miho-attachment-action-btn"
                            />
                          </Tooltip>
                        </Popconfirm>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </FormSection>
  );
}
