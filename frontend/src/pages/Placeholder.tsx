import { Card, Empty } from 'antd';
import { useLocation } from 'react-router-dom';
import { MENU, findLabel } from '@/layouts/menu';

/** Màn hình tạm cho các phân hệ đang được xây dựng. */
export default function Placeholder() {
  const { pathname } = useLocation();
  const title = findLabel(MENU, pathname) ?? 'Không tìm thấy trang';
  return (
    <Card title={title}>
      <Empty description="Chức năng đang được xây dựng" />
    </Card>
  );
}
