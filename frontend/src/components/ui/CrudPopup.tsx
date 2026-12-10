import type { ReactNode } from 'react';
import { App, Button, Drawer, Modal } from 'antd';
import { useIsMobile } from '@/theme';

export type CrudPopupVariant = 'compact' | 'wide' | 'confirm';

export interface CrudPopupProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  variant?: CrudPopupVariant;
  width?: number;
  extra?: ReactNode;
  footer?: ReactNode;
  /** Nếu truyền `onOk`, tự dựng thanh footer chuẩn Huỷ / Lưu có trạng thái loading chống double-click. */
  onOk?: () => void;
  okText?: string;
  cancelText?: string;
  okDanger?: boolean;
  okDisabled?: boolean;
  confirmLoading?: boolean;
  hideCancel?: boolean;
  /** Cảnh báo tránh đóng nhầm khi form đang nhập dở. */
  isDirty?: boolean;
  loading?: boolean;
  children?: ReactNode;
}

/**
 * Popup chuẩn hoá toàn bộ thao tác CRUD trong Miho Manager:
 * - Desktop: mọi biến thể (`compact`, `wide`, `confirm`) dùng Modal căn chính giữa màn hình.
 * - Mobile (< 768px): tự động chuyển thành Bottom Sheet / Full-screen Sheet có drag handle & safe-area.
 */
export default function CrudPopup({
  open,
  onClose,
  title,
  variant = 'compact',
  width,
  extra,
  footer,
  onOk,
  okText = 'Lưu',
  cancelText = 'Huỷ',
  okDanger = false,
  okDisabled = false,
  confirmLoading = false,
  hideCancel = false,
  isDirty = false,
  loading = false,
  children,
}: CrudPopupProps) {
  const isMobile = useIsMobile();
  const { modal } = App.useApp();

  const handleClose = () => {
    if (confirmLoading) return;
    if (isDirty) {
      modal.confirm({
        title: 'Đóng mà không lưu?',
        content: 'Dữ liệu bạn đang nhập chưa được lưu và sẽ bị mất.',
        okText: 'Đóng luôn',
        okButtonProps: { danger: true },
        cancelText: 'Tiếp tục sửa',
        onOk: onClose,
      });
      return;
    }
    onClose();
  };

  const defaultFooter =
    footer !== undefined
      ? footer
      : onOk
        ? (
          <div
            className={[
              'miho-crud-footer',
              isMobile ? 'miho-crud-footer--mobile' : '',
              isMobile && variant === 'confirm' ? 'miho-crud-footer--mobile-confirm' : '',
            ].filter(Boolean).join(' ')}
          >
            {!hideCancel && (
              <Button block={isMobile && variant === 'confirm'} onClick={handleClose} disabled={confirmLoading}>
                {cancelText}
              </Button>
            )}
            <Button
              type="primary"
              danger={okDanger}
              disabled={okDisabled}
              block={isMobile && variant === 'confirm'}
              loading={confirmLoading}
              onClick={onOk}
            >
              {okText}
            </Button>
          </div>
        )
        : null;

  // Mobile (< 768px): luôn dùng Bottom Sheet / Full-screen Sheet
  if (isMobile) {
    return (
      <Drawer
        placement="bottom"
        open={open}
        onClose={handleClose}
        destroyOnHidden
        loading={loading}
        height={variant === 'wide' ? '92dvh' : 'auto'}
        title={
          <div>
            <div className="miho-sheet-handle" />
            <div>{title}</div>
          </div>
        }
        extra={extra}
        footer={defaultFooter}
        styles={{
          wrapper: { height: variant === 'wide' ? '92dvh' : 'auto', maxHeight: '92dvh' },
          header: { paddingTop: 12 },
          body: { padding: '16px', overflowX: 'hidden', overflowY: 'auto' },
          footer: { padding: '12px 16px' },
        }}
      >
        {open ? children : null}
      </Drawer>
    );
  }

  // Desktop: tất cả biến thể đều dùng Modal căn chính giữa màn hình
  const resolvedWidth = width ?? (variant === 'wide' ? 860 : variant === 'confirm' ? 420 : 560);

  return (
    <Modal
      open={open}
      onCancel={handleClose}
      centered
      destroyOnHidden
      loading={loading}
      width={resolvedWidth}
      className={variant === 'wide' ? 'miho-crud-modal miho-crud-modal--wide' : 'miho-crud-modal'}
      title={
        extra ? (
          <div className="miho-crud-modal-title-row">
            <span>{title}</span>
            <div className="miho-crud-modal-title-extra">{extra}</div>
          </div>
        ) : (
          title
        )
      }
      footer={defaultFooter}
    >
      {open ? children : null}
    </Modal>
  );
}
