import { useRef } from 'react';
import { Alert, Button, Checkbox, Input, InputNumber, Segmented, Switch, Tooltip, Typography } from 'antd';
import { ArrowDown, ArrowUp, Plus, Trash } from '@phosphor-icons/react';
import type {
  Align, Block, ColumnItem, CompanyBlock, DocSpec, FieldItem, FieldsBlock, LinesBlock, SignBlock, SignItem,
  TextBlock, TotalItem, TotalsBlock,
} from '@/print/core';
import { MAX_FIELD_ITEMS, MAX_SIGN_ITEMS, moveItem } from './helpers';
import VarTextInput from './VarTextInput';

interface BlockEditorProps {
  block: Block;
  spec: DocSpec;
  validVarKeys: ReadonlySet<string>;
  readOnly: boolean;
  onChange: (next: Block, groupKey?: string) => void;
}

/** Tạo danh sách React key ổn định cho mảng không có trường `id` (như `fields.items`, `sign.items`), tránh thêm trường phụ vào JSON gửi API. */
function useStableRowKeys(scopeKey: string, length: number) {
  const storeRef = useRef<{ scope: string; seq: number; keys: string[] }>({
    scope: scopeKey,
    seq: 0,
    keys: [],
  });

  if (storeRef.current.scope !== scopeKey) {
    storeRef.current = { scope: scopeKey, seq: 0, keys: [] };
  }
  while (storeRef.current.keys.length < length) {
    storeRef.current.seq += 1;
    storeRef.current.keys.push(`${scopeKey}-r${storeRef.current.seq}`);
  }
  if (storeRef.current.keys.length > length) {
    storeRef.current.keys = storeRef.current.keys.slice(0, length);
  }

  const moveKey = (from: number, to: number) => {
    storeRef.current.keys = moveItem(storeRef.current.keys, from, to);
  };
  const removeKey = (idx: number) => {
    storeRef.current.keys = storeRef.current.keys.filter((_, i) => i !== idx);
  };
  const appendKey = () => {
    storeRef.current.seq += 1;
    storeRef.current.keys = [...storeRef.current.keys, `${scopeKey}-r${storeRef.current.seq}`];
  };

  return { keys: storeRef.current.keys, moveKey, removeKey, appendKey };
}

function TextBlockForm({
  block, spec, validVarKeys, readOnly, onChange,
}: {
  block: TextBlock;
  spec: DocSpec;
  validVarKeys: ReadonlySet<string>;
  readOnly: boolean;
  onChange: (next: TextBlock, groupKey?: string) => void;
}) {
  const invalidSize = block.size > 0 && block.size < 6;

  return (
    <div className="miho-pt-subform">
      <VarTextInput
        label="Nội dung"
        multiline
        rows={3}
        showBoldHint
        value={block.text}
        disabled={readOnly}
        vars={spec.vars}
        validVarKeys={validVarKeys}
        placeholder="Nhập chữ hoặc chèn dữ liệu..."
        groupKey={`text:${block.id}:text`}
        onChange={(text, key) => onChange({ ...block, text }, key)}
      />

      <div className="miho-pt-inline-grid">
        <div className="miho-pt-control-group">
          <span className="miho-pt-field-label">Căn lề</span>
          <Segmented
            disabled={readOnly}
            value={block.align}
            options={[
              { value: 'left', label: 'Trái' },
              { value: 'center', label: 'Giữa' },
              { value: 'right', label: 'Phải' },
            ]}
            onChange={(v) => onChange({ ...block, align: v as Align })}
          />
        </div>

        <div className="miho-pt-control-group">
          <span className="miho-pt-field-label">Cỡ chữ (0 = theo cỡ chung)</span>
          <InputNumber<number>
            min={0}
            max={60}
            precision={0}
            addonAfter="px"
            disabled={readOnly}
            value={block.size}
            status={invalidSize ? 'error' : undefined}
            className="miho-w-full tabular-nums"
            onChange={(v) => {
              const raw = v == null ? 0 : Math.trunc(v);
              // Khi bấm nút tăng từ 0 nhảy thẳng lên 6, khi bấm giảm từ 6 về 0.
              let next = raw;
              if (block.size === 0 && raw === 1) next = 6;
              else if (block.size === 6 && raw === 5) next = 0;
              onChange({ ...block, size: Math.max(0, Math.min(60, next)) });
            }}
          />
          {invalidSize && (
            <span className="miho-pt-field-error">Cỡ chữ phải là 0 hoặc từ 6 đến 60 px</span>
          )}
        </div>
      </div>

      <div className="miho-pt-check-row">
        <Checkbox
          disabled={readOnly}
          checked={block.bold}
          onChange={(e) => onChange({ ...block, bold: e.target.checked })}
        >
          In đậm
        </Checkbox>
        <Checkbox
          disabled={readOnly}
          checked={block.italic}
          onChange={(e) => onChange({ ...block, italic: e.target.checked })}
        >
          In nghiêng
        </Checkbox>
        <Checkbox
          disabled={readOnly}
          checked={block.hide_empty}
          onChange={(e) => onChange({ ...block, hide_empty: e.target.checked })}
        >
          Ẩn khi không có dữ liệu
        </Checkbox>
      </div>
    </div>
  );
}

function FieldsBlockForm({
  block, spec, validVarKeys, readOnly, onChange,
}: {
  block: FieldsBlock;
  spec: DocSpec;
  validVarKeys: ReadonlySet<string>;
  readOnly: boolean;
  onChange: (next: FieldsBlock, groupKey?: string) => void;
}) {
  const { keys, moveKey, removeKey, appendKey } = useStableRowKeys(`fields-${block.id}`, block.items.length);

  const updateItem = (idx: number, patch: Partial<FieldItem>, groupKey?: string) => {
    const items = block.items.map((item, i) => (i === idx ? { ...item, ...patch } : item));
    onChange({ ...block, items }, groupKey);
  };

  return (
    <div className="miho-pt-subform">
      <div className="miho-pt-row-between-wrap">
        <div className="miho-pt-control-group">
          <span className="miho-pt-field-label">Bố cục cột</span>
          <Segmented
            disabled={readOnly}
            value={block.columns}
            options={[
              { value: 1, label: '1 cột' },
              { value: 2, label: '2 cột' },
            ]}
            onChange={(v) => onChange({ ...block, columns: v as 1 | 2 })}
          />
        </div>
        {!readOnly && (
          <Button
            size="small"
            icon={<Plus size={14} />}
            disabled={block.items.length >= MAX_FIELD_ITEMS}
            onClick={() => {
              appendKey();
              onChange({
                ...block,
                items: [...block.items, { label: '', value: '', full: false, hide_empty: false }],
              });
            }}
          >
            Thêm dòng
          </Button>
        )}
      </div>

      {!readOnly && (
        <div className="miho-pt-hint">
          Bọc chữ giữa <code>**</code> để in đậm. Tối đa {MAX_FIELD_ITEMS} dòng thông tin.
        </div>
      )}

      <div className="miho-pt-item-list">
        {block.items.map((item, idx) => (
          <div key={keys[idx]} className="miho-pt-item-card">
            <div className="miho-pt-item-head">
              <span className="miho-pt-item-title">Dòng {idx + 1}</span>
              {!readOnly && (
                <div className="miho-pt-icon-actions">
                  <Tooltip title="Đưa lên">
                    <Button
                      size="small"
                      type="text"
                      icon={<ArrowUp size={14} />}
                      aria-label={`Đưa dòng ${idx + 1} lên`}
                      disabled={idx === 0}
                      onClick={() => {
                        moveKey(idx, idx - 1);
                        onChange({ ...block, items: moveItem(block.items, idx, idx - 1) });
                      }}
                    />
                  </Tooltip>
                  <Tooltip title="Đưa xuống">
                    <Button
                      size="small"
                      type="text"
                      icon={<ArrowDown size={14} />}
                      aria-label={`Đưa dòng ${idx + 1} xuống`}
                      disabled={idx === block.items.length - 1}
                      onClick={() => {
                        moveKey(idx, idx + 1);
                        onChange({ ...block, items: moveItem(block.items, idx, idx + 1) });
                      }}
                    />
                  </Tooltip>
                  <Tooltip title="Xoá dòng">
                    <Button
                      size="small"
                      type="text"
                      danger
                      icon={<Trash size={14} />}
                      aria-label={`Xoá dòng ${idx + 1}`}
                      onClick={() => {
                        removeKey(idx);
                        onChange({ ...block, items: block.items.filter((_, i) => i !== idx) });
                      }}
                    />
                  </Tooltip>
                </div>
              )}
            </div>

            <div className="miho-pt-item-fields">
              <VarTextInput
                label="Nhãn"
                value={item.label}
                disabled={readOnly}
                vars={spec.vars}
                validVarKeys={validVarKeys}
                placeholder="VD: Khách hàng"
                groupKey={`fields:${block.id}:${idx}:label`}
                onChange={(label, key) => updateItem(idx, { label }, key)}
              />
              <VarTextInput
                label="Nội dung"
                value={item.value}
                disabled={readOnly}
                vars={spec.vars}
                validVarKeys={validVarKeys}
                placeholder="VD: **{khach_hang}**"
                groupKey={`fields:${block.id}:${idx}:value`}
                onChange={(value, key) => updateItem(idx, { value }, key)}
              />
            </div>

            <div className="miho-pt-check-row">
              <Checkbox
                disabled={readOnly || block.columns === 1}
                checked={block.columns === 1 ? true : item.full}
                onChange={(e) => updateItem(idx, { full: e.target.checked })}
              >
                Chiếm cả hàng
              </Checkbox>
              <Checkbox
                disabled={readOnly}
                checked={item.hide_empty}
                onChange={(e) => updateItem(idx, { hide_empty: e.target.checked })}
              >
                Ẩn khi trống
              </Checkbox>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function LinesBlockForm({
  block, readOnly, onChange,
}: {
  block: LinesBlock;
  readOnly: boolean;
  onChange: (next: LinesBlock, groupKey?: string) => void;
}) {
  const updateCol = (idx: number, patch: Partial<ColumnItem>, groupKey?: string) => {
    const columns = block.columns.map((c, i) => (i === idx ? { ...c, ...patch } : c));
    onChange({ ...block, columns }, groupKey);
  };

  return (
    <div className="miho-pt-subform">
      <div className="miho-pt-row-between-wrap">
        <div className="miho-pt-control-group">
          <span className="miho-pt-field-label">Kiểu hiển thị</span>
          <Segmented
            disabled={readOnly}
            value={block.style}
            options={[
              { value: 'table', label: 'Bảng' },
              { value: 'bill', label: 'Bill' },
            ]}
            onChange={(v) => onChange({ ...block, style: v as 'table' | 'bill' })}
          />
        </div>
      </div>

      {block.style === 'bill' && (
        <div className="miho-pt-hint">
          Kiểu Bill in mỗi mặt hàng 2 dòng (tên hàng, SL × đơn giá và thành tiền), phù hợp giấy K80.
        </div>
      )}

      <Checkbox
        disabled={readOnly}
        checked={block.show_detail}
        onChange={(e) => onChange({ ...block, show_detail: e.target.checked })}
      >
        Hiện lô / serial / ghi chú dưới tên hàng
      </Checkbox>

      <div className="miho-pt-control-group">
        <span className="miho-pt-field-label">Cột trong bảng hàng</span>
        <div className="miho-pt-row-list">
          {block.columns.map((col, idx) => (
            <div key={col.key} className="miho-pt-compact-row">
              <Switch
                size="small"
                disabled={readOnly}
                checked={col.visible}
                aria-label={`Hiện cột ${col.label || col.key}`}
                onChange={(visible) => updateCol(idx, { visible })}
              />
              <Input
                size="small"
                value={col.label}
                disabled={readOnly}
                aria-label={`Tên cột ${col.key}`}
                onChange={(e) => updateCol(idx, { label: e.target.value }, `lines:${block.id}:${col.key}`)}
              />
              {!readOnly && (
                <div className="miho-pt-icon-actions">
                  <Tooltip title="Đưa lên">
                    <Button
                      size="small"
                      type="text"
                      icon={<ArrowUp size={14} />}
                      aria-label={`Đưa cột ${col.label || col.key} lên`}
                      disabled={idx === 0}
                      onClick={() => onChange({ ...block, columns: moveItem(block.columns, idx, idx - 1) })}
                    />
                  </Tooltip>
                  <Tooltip title="Đưa xuống">
                    <Button
                      size="small"
                      type="text"
                      icon={<ArrowDown size={14} />}
                      aria-label={`Đưa cột ${col.label || col.key} xuống`}
                      disabled={idx === block.columns.length - 1}
                      onClick={() => onChange({ ...block, columns: moveItem(block.columns, idx, idx + 1) })}
                    />
                  </Tooltip>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function TotalsBlockForm({
  block, readOnly, onChange,
}: {
  block: TotalsBlock;
  readOnly: boolean;
  onChange: (next: TotalsBlock, groupKey?: string) => void;
}) {
  const updateRow = (idx: number, patch: Partial<TotalItem>, groupKey?: string) => {
    const rows = block.rows.map((r, i) => (i === idx ? { ...r, ...patch } : r));
    onChange({ ...block, rows }, groupKey);
  };

  return (
    <div className="miho-pt-subform">
      <div className="miho-pt-control-group">
        <span className="miho-pt-field-label">Các dòng tổng tiền</span>
        <div className="miho-pt-row-list">
          {block.rows.map((row, idx) => (
            <div key={row.key} className="miho-pt-compact-row miho-pt-compact-row--total">
              <Switch
                size="small"
                disabled={readOnly}
                checked={row.visible}
                aria-label={`Hiện dòng ${row.label || row.key}`}
                onChange={(visible) => updateRow(idx, { visible })}
              />
              <Input
                size="small"
                value={row.label}
                disabled={readOnly}
                aria-label={`Tên dòng ${row.key}`}
                onChange={(e) => updateRow(idx, { label: e.target.value }, `totals:${block.id}:${row.key}`)}
              />
              <Checkbox
                disabled={readOnly}
                checked={row.bold}
                onChange={(e) => updateRow(idx, { bold: e.target.checked })}
              >
                Đậm
              </Checkbox>
              {!readOnly && (
                <div className="miho-pt-icon-actions">
                  <Tooltip title="Đưa lên">
                    <Button
                      size="small"
                      type="text"
                      icon={<ArrowUp size={14} />}
                      aria-label={`Đưa dòng ${row.label || row.key} lên`}
                      disabled={idx === 0}
                      onClick={() => onChange({ ...block, rows: moveItem(block.rows, idx, idx - 1) })}
                    />
                  </Tooltip>
                  <Tooltip title="Đưa xuống">
                    <Button
                      size="small"
                      type="text"
                      icon={<ArrowDown size={14} />}
                      aria-label={`Đưa dòng ${row.label || row.key} xuống`}
                      disabled={idx === block.rows.length - 1}
                      onClick={() => onChange({ ...block, rows: moveItem(block.rows, idx, idx + 1) })}
                    />
                  </Tooltip>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function SignBlockForm({
  block, spec, validVarKeys, readOnly, onChange,
}: {
  block: SignBlock;
  spec: DocSpec;
  validVarKeys: ReadonlySet<string>;
  readOnly: boolean;
  onChange: (next: SignBlock, groupKey?: string) => void;
}) {
  const { keys, moveKey, removeKey, appendKey } = useStableRowKeys(`sign-${block.id}`, block.items.length);

  const updateItem = (idx: number, patch: Partial<SignItem>, groupKey?: string) => {
    const items = block.items.map((item, i) => (i === idx ? { ...item, ...patch } : item));
    onChange({ ...block, items }, groupKey);
  };

  return (
    <div className="miho-pt-subform">
      <div className="miho-pt-row-between-wrap">
        <div className="miho-pt-control-group">
          <span className="miho-pt-field-label">Khoảng trống để ký (0–60 mm)</span>
          <InputNumber<number>
            min={0}
            max={60}
            precision={0}
            addonAfter="mm"
            disabled={readOnly}
            value={block.space}
            className="miho-w-160 tabular-nums"
            onChange={(v) => onChange({ ...block, space: Math.max(0, Math.min(60, v ?? 0)) })}
          />
        </div>
        {!readOnly && (
          <Button
            size="small"
            icon={<Plus size={14} />}
            disabled={block.items.length >= MAX_SIGN_ITEMS}
            onClick={() => {
              appendKey();
              onChange({
                ...block,
                items: [...block.items, { title: 'Người ký', note: '(Ký, họ tên)', name: '' }],
              });
            }}
          >
            Thêm người ký
          </Button>
        )}
      </div>

      {!readOnly && (
        <div className="miho-pt-hint">
          Tối đa {MAX_SIGN_ITEMS} người ký. Bọc chữ giữa <code>**</code> để in đậm.
        </div>
      )}

      <div className="miho-pt-item-list">
        {block.items.map((item, idx) => (
          <div key={keys[idx]} className="miho-pt-item-card">
            <div className="miho-pt-item-head">
              <span className="miho-pt-item-title">Người ký {idx + 1}</span>
              {!readOnly && (
                <div className="miho-pt-icon-actions">
                  <Tooltip title="Đưa lên">
                    <Button
                      size="small"
                      type="text"
                      icon={<ArrowUp size={14} />}
                      aria-label={`Đưa người ký ${idx + 1} lên`}
                      disabled={idx === 0}
                      onClick={() => {
                        moveKey(idx, idx - 1);
                        onChange({ ...block, items: moveItem(block.items, idx, idx - 1) });
                      }}
                    />
                  </Tooltip>
                  <Tooltip title="Đưa xuống">
                    <Button
                      size="small"
                      type="text"
                      icon={<ArrowDown size={14} />}
                      aria-label={`Đưa người ký ${idx + 1} xuống`}
                      disabled={idx === block.items.length - 1}
                      onClick={() => {
                        moveKey(idx, idx + 1);
                        onChange({ ...block, items: moveItem(block.items, idx, idx + 1) });
                      }}
                    />
                  </Tooltip>
                  <Tooltip title="Xoá người ký">
                    <Button
                      size="small"
                      type="text"
                      danger
                      icon={<Trash size={14} />}
                      aria-label={`Xoá người ký ${idx + 1}`}
                      onClick={() => {
                        removeKey(idx);
                        onChange({ ...block, items: block.items.filter((_, i) => i !== idx) });
                      }}
                    />
                  </Tooltip>
                </div>
              )}
            </div>

            <div className="miho-pt-item-fields">
              <VarTextInput
                label="Chức danh"
                value={item.title}
                disabled={readOnly}
                vars={spec.vars}
                validVarKeys={validVarKeys}
                placeholder="VD: Người lập phiếu"
                groupKey={`sign:${block.id}:${idx}:title`}
                onChange={(title, key) => updateItem(idx, { title }, key)}
              />
              <VarTextInput
                label="Ghi chú"
                value={item.note}
                disabled={readOnly}
                vars={spec.vars}
                validVarKeys={validVarKeys}
                placeholder="VD: (Ký, họ tên)"
                groupKey={`sign:${block.id}:${idx}:note`}
                onChange={(note, key) => updateItem(idx, { note }, key)}
              />
              <VarTextInput
                label="Tên in sẵn"
                value={item.name}
                disabled={readOnly}
                vars={spec.vars}
                validVarKeys={validVarKeys}
                placeholder="VD: {nguoi_lap}"
                groupKey={`sign:${block.id}:${idx}:name`}
                onChange={(name, key) => updateItem(idx, { name }, key)}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function CompanyBlockForm({
  block, spec, validVarKeys, readOnly, onChange,
}: {
  block: CompanyBlock;
  spec: DocSpec;
  validVarKeys: ReadonlySet<string>;
  readOnly: boolean;
  onChange: (next: CompanyBlock, groupKey?: string) => void;
}) {
  return (
    <div className="miho-pt-subform">
      <Alert
        type="info"
        showIcon
        message="Logo và thông tin đơn vị lấy từ Cấu hình hệ thống"
      />

      <div className="miho-pt-check-row">
        <Checkbox
          disabled={readOnly}
          checked={block.show_logo}
          onChange={(e) => onChange({ ...block, show_logo: e.target.checked })}
        >
          Hiện logo
        </Checkbox>
        <Checkbox
          disabled={readOnly}
          checked={block.show_address}
          onChange={(e) => onChange({ ...block, show_address: e.target.checked })}
        >
          Địa chỉ
        </Checkbox>
        <Checkbox
          disabled={readOnly}
          checked={block.show_tax_code}
          onChange={(e) => onChange({ ...block, show_tax_code: e.target.checked })}
        >
          Mã số thuế
        </Checkbox>
        <Checkbox
          disabled={readOnly}
          checked={block.show_phone}
          onChange={(e) => onChange({ ...block, show_phone: e.target.checked })}
        >
          Điện thoại
        </Checkbox>
        <Checkbox
          disabled={readOnly}
          checked={block.show_email}
          onChange={(e) => onChange({ ...block, show_email: e.target.checked })}
        >
          Email
        </Checkbox>
      </div>

      <div className="miho-pt-control-group">
        <span className="miho-pt-field-label">Chiều cao logo (5–60 mm)</span>
        <InputNumber<number>
          min={5}
          max={60}
          precision={0}
          addonAfter="mm"
          disabled={readOnly || !block.show_logo}
          value={block.logo_height}
          className="miho-w-160 tabular-nums"
          onChange={(v) => onChange({ ...block, logo_height: Math.max(5, Math.min(60, v ?? 14)) })}
        />
      </div>

      <VarTextInput
        label="Chữ góc phải"
        multiline
        rows={2}
        showBoldHint
        value={block.right_text}
        disabled={readOnly}
        vars={spec.vars}
        validVarKeys={validVarKeys}
        placeholder="VD: **Mẫu số 01-VT**"
        groupKey={`company:${block.id}:right`}
        onChange={(right_text, key) => onChange({ ...block, right_text }, key)}
      />
    </div>
  );
}

/** Form chỉnh sửa chi tiết cho từng loại khối mẫu in. */
export default function BlockEditor({ block, spec, validVarKeys, readOnly, onChange }: BlockEditorProps) {
  return (
    <div className="miho-pt-block-body">
      <div className="miho-pt-control-group">
        <span className="miho-pt-field-label">Tên khối (hiển thị khi thiết kế)</span>
        <Input
          size="small"
          maxLength={100}
          value={block.name}
          disabled={readOnly}
          onChange={(e) => onChange({ ...block, name: e.target.value }, `name:${block.id}`)}
        />
      </div>

      {block.type === 'text' && (
        <TextBlockForm block={block} spec={spec} validVarKeys={validVarKeys} readOnly={readOnly} onChange={onChange} />
      )}
      {block.type === 'fields' && (
        <FieldsBlockForm block={block} spec={spec} validVarKeys={validVarKeys} readOnly={readOnly} onChange={onChange} />
      )}
      {block.type === 'lines' && (
        <LinesBlockForm block={block} readOnly={readOnly} onChange={onChange} />
      )}
      {block.type === 'totals' && (
        <TotalsBlockForm block={block} readOnly={readOnly} onChange={onChange} />
      )}
      {block.type === 'sign' && (
        <SignBlockForm block={block} spec={spec} validVarKeys={validVarKeys} readOnly={readOnly} onChange={onChange} />
      )}
      {block.type === 'company' && (
        <CompanyBlockForm block={block} spec={spec} validVarKeys={validVarKeys} readOnly={readOnly} onChange={onChange} />
      )}
      {block.type === 'divider' && (
        <Typography.Text type="secondary" className="miho-pt-hint">
          Đường kẻ nét đứt ngăn cách giữa các khối trên phiếu in.
        </Typography.Text>
      )}
    </div>
  );
}
