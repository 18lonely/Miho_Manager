import type { ReactNode } from 'react';

export interface FormSectionProps {
  title: string;
  description?: string;
  icon?: ReactNode;
  extra?: ReactNode;
  /** 'card' (mặc định): khối trắng nổi trên nền modal dịu; 'subtle': khối nền dịu bên trong card/trang */
  variant?: 'card' | 'subtle';
  children: ReactNode;
  className?: string;
}

/**
 * Khối phân nhóm nội dung form chuẩn hoá của Miho Manager:
 * Tạo phân cấp thị giác rõ ràng (icon + tiêu đề + mô tả ngắn + nội dung),
 * giữ khoảng cách theo thang 4px và đồng bộ màu Rose Berry (Light & Dark).
 */
export default function FormSection({
  title,
  description,
  icon,
  extra,
  variant = 'card',
  children,
  className,
}: FormSectionProps) {
  const cls = [
    'miho-form-section',
    variant === 'subtle' ? 'miho-form-section--subtle' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <section className={cls}>
      <header className="miho-form-section-head">
        <div className="miho-form-section-head-main">
          {icon && <span className="miho-form-section-icon" aria-hidden="true">{icon}</span>}
          <div className="miho-form-section-titles">
            <h4 className="miho-form-section-title">{title}</h4>
            {description && <p className="miho-form-section-desc">{description}</p>}
          </div>
        </div>
        {extra && <div className="miho-form-section-extra">{extra}</div>}
      </header>
      <div className="miho-form-section-body">{children}</div>
    </section>
  );
}
