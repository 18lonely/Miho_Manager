import type { ReactNode } from 'react';
import { Button, Empty } from 'antd';
import { Plus } from '@phosphor-icons/react';

/** Trạng thái trống rõ nghĩa tiếng Việt kèm nút hành động trực tiếp. */
export default function EmptyState({
  description = 'Chưa có dữ liệu nào',
  actionLabel,
  onAction,
  extra,
}: {
  description?: ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  extra?: ReactNode;
}) {
  return (
    <Empty
      image={Empty.PRESENTED_IMAGE_SIMPLE}
      description={<span className="miho-text-secondary">{description}</span>}
      className="miho-empty-state"
    >
      {actionLabel && onAction && (
        <Button type="primary" icon={<Plus />} onClick={onAction}>
          {actionLabel}
        </Button>
      )}
      {extra}
    </Empty>
  );
}
