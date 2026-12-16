import type { ReactNode } from 'react';
import { App, Button, Drawer, Modal } from 'antd';
import { useIsMobile } from '@/theme';

export type CrudPopupVariant = 'compact' | 'wide' | 'confirm';
export type CrudPopupDesktopMode = 'modal' | 'drawer';

export interface CrudPopupProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  variant?: CrudPopupVariant;
  /** Chế độ hiển thị trên Desktop: `modal` (căn giữa, mặc định) hoặc `drawer` (trượt cạnh phải kiểu Arc UI). */
  desktopMode?: CrudPopupDesktopMode;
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
  desktopMode = 'modal',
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

  const footerClass = [
    'miho-crud-footer',
    isMobile ? 'miho-crud-footer--mobile' : '',
    isMobile && variant === 'confirm' ? 'miho-crud-footer--mobile-confirm' : '',
  ].filter(Boolean).join(' ');

  // Chuẩn hoá 1 vị trí duy nhất: đưa nút hành động (`extra` hoặc `onOk`) xuống Footer cố định đáy popup
  const moveExtraToFooter = footer === undefined && !onOk && Boolean(extra);
  const headerExtra = moveExtraToFooter ? undefined : extra;

  const defaultFooter =
    footer !== undefined
      ? footer
      : onOk
        ? (
          <div className={footerClass}>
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
        : moveExtraToFooter
          ? <div className={footerClass}>{extra}</div>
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
        className="miho-crud-drawer"
        title={
          <div className="miho-crud-drawer-title">
            <div className="miho-sheet-handle" />
            <div className="miho-crud-drawer-title-text">{title}</div>
          </div>
        }
        extra={headerExtra}
        footer={defaultFooter}
        styles={{
          wrapper: { height: variant === 'wide' ? '92dvh' : 'auto', maxHeight: '92dvh' },
        }}
      >
        {open ? children : null}
      </Drawer>
    );
  }

  // Desktop: mặc định Modal căn giữa; khi desktopMode="drawer" dùng Slide-over Drawer cạnh phải (Arc UI pattern)
  const resolvedWidth = width ?? (variant === 'wide' ? 860 : variant === 'confirm' ? 420 : 560);

  if (desktopMode === 'drawer') {
    return (
      <Drawer
        placement="right"
        open={open}
        onClose={handleClose}
        destroyOnHidden
        loading={loading}
        width={resolvedWidth}
        className="miho-crud-drawer"
        title={title}
        extra={headerExtra}
        footer={defaultFooter}
      >
        {open ? children : null}
      </Drawer>
    );
  }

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
        headerExtra ? (
          <div className="miho-crud-modal-title-row">
            <span>{title}</span>
            <div className="miho-crud-modal-title-extra">{headerExtra}</div>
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
