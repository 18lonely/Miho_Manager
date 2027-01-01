import { useMemo, useRef, useState } from 'react';
import { Button, Input, Popover, Typography, type InputRef } from 'antd';
import type { TextAreaRef } from 'antd/es/input/TextArea';
import { BracketsCurly, MagnifyingGlass, WarningCircle } from '@phosphor-icons/react';
import { findUnknownVars, normalizeSearch } from './helpers';

interface VarTextInputProps {
  value: string;
  /** `groupKey` chỉ có khi gõ; chèn dữ liệu là một bước hoàn tác riêng. */
  onChange: (next: string, groupKey?: string) => void;
  groupKey: string;
  vars: [string, string][];
  validVarKeys: ReadonlySet<string>;
  multiline?: boolean;
  rows?: number;
  placeholder?: string;
  disabled?: boolean;
  label?: string;
  showBoldHint?: boolean;
  ariaLabel?: string;
}

/** Ô nhập chữ hỗ trợ chèn biến `{ma}` tại vị trí con trỏ và cảnh báo biến không hợp lệ. */
export default function VarTextInput({
  value,
  onChange,
  groupKey,
  vars,
  validVarKeys,
  multiline = false,
  rows = 3,
  placeholder,
  disabled = false,
  label,
  showBoldHint = false,
  ariaLabel,
}: VarTextInputProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const inputRef = useRef<InputRef>(null);
  const textAreaRef = useRef<TextAreaRef>(null);
  const cursorRef = useRef<{ start: number; end: number }>({ start: value.length, end: value.length });

  const getNativeEl = (): HTMLInputElement | HTMLTextAreaElement | null => {
    if (multiline) return textAreaRef.current?.resizableTextArea?.textArea ?? null;
    return inputRef.current?.input ?? null;
  };

  const rememberCursor = () => {
    const el = getNativeEl();
    if (!el) return;
    cursorRef.current = {
      start: el.selectionStart ?? value.length,
      end: el.selectionEnd ?? value.length,
    };
  };

  const insertVar = (code: string) => {
    const token = `{${code}}`;
    const start = Math.min(cursorRef.current.start, value.length);
    const end = Math.min(Math.max(cursorRef.current.end, start), value.length);
    const next = `${value.slice(0, start)}${token}${value.slice(end)}`;
    const nextPos = start + token.length;
    cursorRef.current = { start: nextPos, end: nextPos };
    onChange(next);
    setOpen(false);
    setSearch('');
    requestAnimationFrame(() => {
      const el = getNativeEl();
      if (el) {
        el.focus();
        el.setSelectionRange(nextPos, nextPos);
      }
    });
  };

  const filteredVars = useMemo(() => {
    const q = normalizeSearch(search);
    if (!q) return vars;
    return vars.filter(([code, title]) => normalizeSearch(title).includes(q) || code.includes(q));
  }, [vars, search]);

  const unknownVars = useMemo(() => findUnknownVars(value, validVarKeys), [value, validVarKeys]);

  const pickerContent = (
    <div className="miho-pt-var-popover">
      <Input
        size="small"
        allowClear
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Tìm trường dữ liệu..."
        prefix={<MagnifyingGlass size={14} />}
        aria-label="Tìm trường dữ liệu"
      />
      <div className="miho-pt-var-list">
        {filteredVars.length === 0 ? (
          <Typography.Text type="secondary" className="miho-pt-var-empty">
            Không tìm thấy trường phù hợp
          </Typography.Text>
        ) : (
          filteredVars.map(([code, title]) => (
            <button
              key={code}
              type="button"
              className="miho-pt-var-item"
              onClick={() => insertVar(code)}
            >
              <span className="miho-pt-var-label">{title}</span>
              <code className="miho-pt-var-code">{`{${code}}`}</code>
            </button>
          ))
        )}
      </div>
    </div>
  );

  return (
    <div className="miho-pt-var-field">
      {(label || !disabled) && (
        <div className="miho-pt-var-head">
          {label ? <span className="miho-pt-field-label">{label}</span> : <span />}
          {!disabled && (
            <Popover
              open={open}
              onOpenChange={(next) => {
                if (next) rememberCursor();
                else setSearch('');
                setOpen(next);
              }}
              trigger="click"
              placement="bottomRight"
              content={pickerContent}
            >
              <Button size="small" type="link" className="miho-pt-insert-btn" icon={<BracketsCurly size={14} />}>
                Chèn dữ liệu
              </Button>
            </Popover>
          )}
        </div>
      )}

      {multiline ? (
        <Input.TextArea
          ref={textAreaRef}
          rows={rows}
          value={value}
          disabled={disabled}
          placeholder={placeholder}
          aria-label={ariaLabel ?? label}
          status={unknownVars.length > 0 ? 'warning' : undefined}
          onChange={(e) => {
            onChange(e.target.value, groupKey);
            cursorRef.current = {
              start: e.target.selectionStart ?? e.target.value.length,
              end: e.target.selectionEnd ?? e.target.value.length,
            };
          }}
          onSelect={rememberCursor}
          onKeyUp={rememberCursor}
          onMouseUp={rememberCursor}
          onBlur={rememberCursor}
        />
      ) : (
        <Input
          ref={inputRef}
          value={value}
          disabled={disabled}
          placeholder={placeholder}
          aria-label={ariaLabel ?? label}
          status={unknownVars.length > 0 ? 'warning' : undefined}
          onChange={(e) => {
            onChange(e.target.value, groupKey);
            cursorRef.current = {
              start: e.target.selectionStart ?? e.target.value.length,
              end: e.target.selectionEnd ?? e.target.value.length,
            };
          }}
          onSelect={rememberCursor}
          onKeyUp={rememberCursor}
          onMouseUp={rememberCursor}
          onBlur={rememberCursor}
        />
      )}

      {unknownVars.length > 0 && (
        <div className="miho-pt-var-warn" role="alert">
          <WarningCircle size={14} weight="fill" aria-hidden="true" />
          <span>
            Biến không có trong loại phiếu này:{' '}
            {unknownVars.map((k) => `{${k}}`).join(', ')}
          </span>
        </div>
      )}

      {showBoldHint && !disabled && (
        <div className="miho-pt-hint">
          Bọc chữ giữa <code>**</code> để in đậm (vd <code>**Tiêu đề**</code>).
        </div>
      )}
    </div>
  );
}
