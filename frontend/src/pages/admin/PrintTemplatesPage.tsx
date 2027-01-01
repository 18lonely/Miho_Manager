import { useMemo, useState } from 'react';
import { App, Button, Card, Form, Input, Popconfirm, Spin, Tag, Typography } from 'antd';
import { CheckCircle, Copy, Eye, PencilSimple, Printer, Trash } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, problemOf } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { applyFormErrors, fmtDateTime } from '@/components/common';
import CrudPopup from '@/components/ui/CrudPopup';
import { ReportErrorAlert } from '@/pages/reports/reportCommon';
import { DOC_SPECS, type DocSpec, type DocType, type Layout, type PaperSize } from '@/print/core';
import { cloneLayout, type TemplateRow } from './printTemplates/helpers';
import TemplateEditorPopup, { type EditorTarget } from './printTemplates/TemplateEditorPopup';

interface CopySource {
  doc_type: DocType;
  doc_label: string;
  source_name: string;
  paper_size: PaperSize;
  layout: Layout;
}

/** Danh sách mẫu in theo từng loại chứng từ (§5.15, UC-SYS-09). */
export default function PrintTemplatesPage() {
  const { can } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [copyForm] = Form.useForm<{ name: string }>();

  const canCreate = can('admin.print_template.create');
  const canUpdate = can('admin.print_template.update');
  const canDelete = can('admin.print_template.delete');

  const [editorTarget, setEditorTarget] = useState<EditorTarget | null>(null);
  const [copySource, setCopySource] = useState<CopySource | null>(null);

  const listQuery = useQuery({
    queryKey: ['print-templates'],
    queryFn: async () => (await api.get<{ items: TemplateRow[] }>('/print-templates')).data.items,
  });

  const grouped = useMemo(() => {
    const map = new Map<DocType, TemplateRow[]>();
    for (const item of listQuery.data ?? []) {
      const arr = map.get(item.doc_type);
      if (arr) arr.push(item);
      else map.set(item.doc_type, [item]);
    }
    return map;
  }, [listQuery.data]);

  const setDefaultMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.post(`/print-templates/${id}/default`);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['print-templates'] });
      void message.success('Đã đặt làm mẫu mặc định khi in');
    },
    onError: (e) => void message.error(problemOf(e).title),
  });

  const resetDefaultMutation = useMutation({
    mutationFn: async (docType: DocType) => {
      await api.post('/print-templates/reset-default', { doc_type: docType });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['print-templates'] });
      void message.success('Đã chuyển về dùng Mẫu gốc khi in');
    },
    onError: (e) => void message.error(problemOf(e).title),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.delete(`/print-templates/${id}`);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['print-templates'] });
      void message.success('Đã xoá mẫu in');
    },
    onError: (e) => void message.error(problemOf(e).title),
  });

  const createCopyMutation = useMutation({
    mutationFn: async ({ source, name }: { source: CopySource; name: string }) => {
      const res = await api.post<TemplateRow>('/print-templates', {
        doc_type: source.doc_type,
        name: name.trim(),
        paper_size: source.paper_size,
        layout: cloneLayout(source.layout),
      });
      return res.data;
    },
    onSuccess: (created) => {
      void qc.invalidateQueries({ queryKey: ['print-templates'] });
      setCopySource(null);
      copyForm.resetFields();
      setEditorTarget({ kind: 'template', row: created });
      void message.success('Đã tạo mẫu mới');
    },
    onError: (e) => {
      const msg = applyFormErrors(copyForm, e);
      if (msg) void message.error(msg);
    },
  });

  const openCopyFromOriginal = (spec: DocSpec) => {
    const existingCount = (grouped.get(spec.type) ?? []).length;
    const suggested = existingCount === 0 ? `${spec.label} (tuỳ chỉnh)` : `${spec.label} (mẫu ${existingCount + 1})`;
    copyForm.setFieldsValue({ name: suggested });
    setCopySource({
      doc_type: spec.type,
      doc_label: spec.label,
      source_name: 'Mẫu gốc',
      paper_size: spec.paper,
      layout: spec.layout,
    });
  };

  const openCopyFromTemplate = (spec: DocSpec, row: TemplateRow) => {
    copyForm.setFieldsValue({ name: `${row.name} (bản sao)` });
    setCopySource({
      doc_type: spec.type,
      doc_label: spec.label,
      source_name: row.name,
      paper_size: row.paper_size,
      layout: row.layout,
    });
  };

  const submitCopy = () => {
    if (!copySource) return;
    void copyForm.validateFields().then((values) => {
      createCopyMutation.mutate({ source: copySource, name: values.name });
    }).catch(() => undefined);
  };

  const switchingDefault = setDefaultMutation.isPending || resetDefaultMutation.isPending;

  return (
    <Card
      title="Mẫu in chứng từ"
      extra={
        <Typography.Text type="secondary" className="miho-pt-page-note">
          Quản lý bố cục in cho {DOC_SPECS.length} loại phiếu
        </Typography.Text>
      }
    >
      {listQuery.isError ? (
        <ReportErrorAlert error={listQuery.error} onRetry={() => listQuery.refetch()} />
      ) : listQuery.isLoading ? (
        <div className="miho-pt-loading">
          <Spin />
        </div>
      ) : (
        <div className="miho-pt-groups">
          {DOC_SPECS.map((spec) => {
            const rows = grouped.get(spec.type) ?? [];
            const hasCustomDefault = rows.some((r) => r.is_default);

            return (
              <section key={spec.type} className="miho-pt-group" aria-label={spec.label}>
                <header className="miho-pt-group-head">
                  <div className="miho-pt-group-title">
                    <Printer size={18} weight="duotone" className="miho-pt-group-icon" aria-hidden="true" />
                    <Typography.Text strong className="miho-pt-group-name">
                      {spec.label}
                    </Typography.Text>
                    <Tag className="miho-pt-paper-tag">{spec.paper}</Tag>
                  </div>
                  <Typography.Text type="secondary" className="miho-text-xs">
                    {rows.length > 0 ? `${rows.length} mẫu tuỳ chỉnh` : 'Đang dùng mẫu gốc'}
                  </Typography.Text>
                </header>

                <div className="miho-pt-rows">
                  {/* Dòng đầu luôn là Mẫu gốc */}
                  <div className={`miho-pt-row ${!hasCustomDefault ? 'miho-pt-row--active' : ''}`}>
                    <div className="miho-pt-row-info">
                      <div className="miho-pt-row-name-wrap">
                        <span className="miho-pt-row-name">Mẫu gốc</span>
                        <Tag className="miho-pt-paper-tag">{spec.paper}</Tag>
                        {!hasCustomDefault && (
                          <span className="miho-pt-active-badge">
                            <CheckCircle size={14} weight="fill" aria-hidden="true" />
                            Đang dùng khi in
                          </span>
                        )}
                      </div>
                      <Typography.Text type="secondary" className="miho-text-xs">
                        Mẫu chuẩn của hệ thống (chỉ xem, không sửa hoặc xoá)
                      </Typography.Text>
                    </div>

                    <div className="miho-pt-row-actions">
                      <Button
                        size="small"
                        icon={<Eye size={14} />}
                        onClick={() => setEditorTarget({ kind: 'original', docType: spec.type })}
                      >
                        Xem
                      </Button>
                      {canCreate && (
                        <Button
                          size="small"
                          icon={<Copy size={14} />}
                          onClick={() => openCopyFromOriginal(spec)}
                        >
                          Sao chép thành mẫu mới
                        </Button>
                      )}
                      {canUpdate && hasCustomDefault && (
                        <Button
                          size="small"
                          type="primary"
                          ghost
                          loading={switchingDefault}
                          onClick={() => resetDefaultMutation.mutate(spec.type)}
                        >
                          Dùng mẫu này
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Các mẫu tuỳ chỉnh đã lưu trong CSDL */}
                  {rows.map((row) => (
                    <div key={row.id} className={`miho-pt-row ${row.is_default ? 'miho-pt-row--active' : ''}`}>
                      <div className="miho-pt-row-info">
                        <div className="miho-pt-row-name-wrap">
                          <span className="miho-pt-row-name">{row.name}</span>
                          <Tag className="miho-pt-paper-tag">{row.paper_size}</Tag>
                          {row.is_default && (
                            <span className="miho-pt-active-badge">
                              <CheckCircle size={14} weight="fill" aria-hidden="true" />
                              Đang dùng khi in
                            </span>
                          )}
                        </div>
                        <Typography.Text type="secondary" className="miho-text-xs tabular-nums">
                          Cập nhật: {fmtDateTime(row.updated_at)}
                        </Typography.Text>
                      </div>

                      <div className="miho-pt-row-actions">
                        <Button
                          size="small"
                          icon={canUpdate ? <PencilSimple size={14} /> : <Eye size={14} />}
                          onClick={() => setEditorTarget({ kind: 'template', row })}
                        >
                          {canUpdate ? 'Sửa' : 'Xem'}
                        </Button>
                        {canCreate && (
                          <Button
                            size="small"
                            icon={<Copy size={14} />}
                            onClick={() => openCopyFromTemplate(spec, row)}
                          >
                            Sao chép
                          </Button>
                        )}
                        {canUpdate && !row.is_default && (
                          <Button
                            size="small"
                            type="primary"
                            ghost
                            loading={switchingDefault}
                            onClick={() => setDefaultMutation.mutate(row.id)}
                          >
                            Dùng mẫu này
                          </Button>
                        )}
                        {canDelete && (
                          <Popconfirm
                            title={`Xoá mẫu "${row.name}"?`}
                            description={row.is_default
                              ? 'Mẫu này đang được dùng khi in. Sau khi xoá, loại phiếu sẽ quay về dùng Mẫu gốc.'
                              : 'Hành động này không thể hoàn tác.'}
                            okText="Xoá"
                            cancelText="Không"
                            okButtonProps={{ danger: true }}
                            onConfirm={() => deleteMutation.mutate(row.id)}
                          >
                            <Button size="small" danger icon={<Trash size={14} />}>
                              Xoá
                            </Button>
                          </Popconfirm>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}

      <TemplateEditorPopup
        target={editorTarget}
        onClose={() => setEditorTarget(null)}
        onSaved={(updated) => setEditorTarget({ kind: 'template', row: updated })}
        onRequestCopyOriginal={openCopyFromOriginal}
      />

      <CrudPopup
        open={copySource !== null}
        variant="compact"
        title="Sao chép thành mẫu mới"
        okText="Tạo và soạn mẫu"
        confirmLoading={createCopyMutation.isPending}
        onOk={submitCopy}
        onClose={() => {
          setCopySource(null);
          copyForm.resetFields();
        }}
      >
        {copySource && (
          <Form form={copyForm} layout="vertical" onFinish={submitCopy}>
            <Typography.Paragraph type="secondary" className="miho-mb-3">
              Tạo bản sao từ <strong>{copySource.source_name}</strong> của loại phiếu{' '}
              <strong>{copySource.doc_label}</strong>. Tạo xong sẽ mở ngay màn soạn mẫu.
            </Typography.Paragraph>
            <Form.Item
              name="name"
              label="Tên mẫu mới"
              rules={[
                { required: true, whitespace: true, message: 'Nhập tên mẫu in' },
                { max: 255, message: 'Tên mẫu tối đa 255 ký tự' },
              ]}
            >
              <Input maxLength={255} autoFocus placeholder="VD: Đơn bán hàng - Khổ A5" />
            </Form.Item>
          </Form>
        )}
      </CrudPopup>
    </Card>
  );
}
