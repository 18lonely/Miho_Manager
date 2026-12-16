import { useEffect, useRef, useState } from 'react';
import { Button, Input, type InputRef } from 'antd';
import { Check, PencilSimple, X } from '@phosphor-icons/react';

export interface InlineEditProps {
  value: string;
  onSave: (next: string) => Promise<void> | void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Chỉnh sửa trực tiếp tại chỗ (tham chiếu Arc UI InlineEdit):
 * - Click hoặc nhấn Enter để chuyển văn bản thành ô nhập không nhảy layout.
 * - Enter để lưu (hỗ trợ Promise + tự rollback nếu lỗi), Escape để huỷ.
 */
export default function InlineEdit({
  value,
  onSave,
  placeholder = 'Nhập giá trị…',
  disabled = false,
  className,
}: InlineEditProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<InputRef>(null);

  useEffect(() => {
    if (editing) {
      setDraft(value);
      window.setTimeout(() => inputRef.current?.focus({ cursor: 'end' }), 0);
    }
  }, [editing, value]);

  const commit = async () => {
    const trimmed = draft.trim();
    if (trimmed === value) {
      setEditing(false);
      return;
    }
    setSaving(true);
    try {
      await onSave(trimmed);
      setEditing(false);
    } catch {
      setDraft(value);
    } finally {
      setSaving(false);
    }
  };

  if (disabled) {
    return <span className={className}>{value || placeholder}</span>;
  }

  if (!editing) {
    return (
      <button
        type="button"
        className={className ? `miho-inline-edit-trigger ${className}` : 'miho-inline-edit-trigger'}
        onClick={() => setEditing(true)}
      >
        <span>{value || placeholder}</span>
        <PencilSimple size={13} className="miho-inline-edit-icon" aria-hidden="true" />
      </button>
    );
  }

  return (
    <span className="miho-inline-edit-box">
      <Input
        ref={inputRef}
        size="small"
        value={draft}
        disabled={saving}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onPressEnter={commit}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setDraft(value);
            setEditing(false);
          }
        }}
      />
      <Button
        size="small"
        type="primary"
        loading={saving}
        icon={<Check size={13} />}
        onClick={commit}
        aria-label="Lưu"
      />
      <Button
        size="small"
        disabled={saving}
        icon={<X size={13} />}
        onClick={() => {
          setDraft(value);
          setEditing(false);
        }}
        aria-label="Huỷ"
      />
    </span>
  );
}
