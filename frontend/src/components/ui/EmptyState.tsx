import type { ReactNode } from 'react';
import { Button, Empty } from 'antd';
import { PlusOutlined } from '@ant-design/icons';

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
      description={<span style={{ color: 'var(--text-secondary)' }}>{description}</span>}
      style={{ padding: '24px 12px' }}
    >
      {actionLabel && onAction && (
        <Button type="primary" icon={<PlusOutlined />} onClick={onAction}>
          {actionLabel}
        </Button>
      )}
      {extra}
    </Empty>
  );
}
