import { Card, Empty } from 'antd';
import { useLocation } from 'react-router-dom';
import { findLabelByPath } from '@/layouts/navigation';

/** Màn hình tạm cho các phân hệ đang được xây dựng. */
export default function Placeholder() {
  const { pathname } = useLocation();
  const title = findLabelByPath(pathname) ?? 'Không tìm thấy trang';
  return (
    <Card title={title}>
      <Empty description="Chức năng đang được xây dựng" />
    </Card>
  );
}
