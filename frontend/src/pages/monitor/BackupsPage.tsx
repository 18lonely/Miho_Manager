import { Alert, App, Button, Card, Col, Popconfirm, Progress, Row, Space, Tag, Tooltip, Typography } from 'antd';
import { CloudArrowUp, DownloadSimple, ShieldCheck } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, problemOf } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { fmtDateTime } from '@/components/common';
import DataTable from '@/components/DataTable';

interface Job {
  id: number;
  name: string;
  cron: string;
  target: 'LOCAL' | 'REMOTE';
  include_db: boolean;
  include_files: boolean;
  retention_days: number;
  is_active: boolean;
}

interface Run {
  id: number;
  job_name: string | null;
  trigger_type: 'SCHEDULE' | 'MANUAL';
  created_by_name: string | null;
  started_at: string;
  finished_at: string | null;
  status: Status;
  size_bytes: number | null;
  location: string | null;
  remote_location: string | null;
  sha256: string | null;
  restore_verified: boolean;
  restore_status: Status | null;
  restore_checked_at: string | null;
  restore_note: string | null;
  error: string | null;
  file_exists: boolean;
}

interface Disk {
  path: string;
  label: string;
  total_bytes: number;
  free_bytes: number;
  free_pct: number;
}

interface Overview {
  jobs: Job[];
  runs: Run[];
  disks: Disk[];
  min_free_pct: number;
}

type Status = 'QUEUED' | 'RUNNING' | 'SUCCESS' | 'FAILED';

const STATUS: Record<Status, { label: string; color: string }> = {
  QUEUED: { label: 'Chờ chạy', color: 'default' },
  RUNNING: { label: 'Đang chạy', color: 'processing' },
  SUCCESS: { label: 'Thành công', color: 'green' },
  FAILED: { label: 'Lỗi', color: 'red' },
};

const fmtSize = (b?: number | null) => {
  if (b == null) return '—';
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 ** 3) return `${(b / 1024 / 1024).toFixed(1)} MB`;
  return `${(b / 1024 ** 3).toFixed(1)} GB`;
};

/** Lịch dạng "M H * * *" → "01:00 hằng ngày". */
const fmtCron = (c: string) => {
  const [m, h, ...rest] = c.split(/\s+/);
  if (rest.join(' ') === '* * *' && /^\d+$/.test(m) && /^\d+$/.test(h)) return `${h.padStart(2, '0')}:${m.padStart(2, '0')} hằng ngày`;
  return c;
};

const fileName = (p: string) => p.split('/').pop() ?? p;

export default function BackupsPage() {
  const { can } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const { data, isFetching } = useQuery({
    queryKey: ['backups'],
    queryFn: async () => (await api.get<Overview>('/monitor/backups')).data,
    // Đang có lượt chờ / chạy thì tự làm mới để thấy kết quả.
    refetchInterval: (q) =>
      q.state.data?.runs.some((r) => ['QUEUED', 'RUNNING'].includes(r.status) || ['QUEUED', 'RUNNING'].includes(r.restore_status ?? ''))
        ? 5000 : false,
  });
  const done = (msg: string) => {
    message.success(msg);
    qc.invalidateQueries({ queryKey: ['backups'] });
  };
  const run = useMutation({
    mutationFn: async () => (await api.post('/monitor/backups/run')).data,
    onSuccess: () => done('Đã gửi yêu cầu sao lưu, dịch vụ sao lưu sẽ chạy trong khoảng 20 giây'),
    onError: (e) => message.error(problemOf(e).title),
  });
  const check = useMutation({
    mutationFn: async (id: number) => (await api.post(`/monitor/backups/runs/${id}/restore-check`)).data,
    onSuccess: () => done('Đã gửi yêu cầu kiểm tra khôi phục'),
    onError: (e) => message.error(problemOf(e).title),
  });
  const download = useMutation({
    mutationFn: async (r: Run) => {
      const res = await api.get<Blob>(`/monitor/backups/runs/${r.id}/download`, { responseType: 'blob', timeout: 0 });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName(r.location ?? `backup-${r.id}.sql.gz.enc`);
      a.click();
      URL.revokeObjectURL(url);
    },
    onError: (e) => message.error(problemOf(e).title),
  });

  const runs = data?.runs ?? [];
  const lastOk = runs.find((r) => r.status === 'SUCCESS');
  const busy = runs.some((r) => ['QUEUED', 'RUNNING'].includes(r.status));
  const minFree = data?.min_free_pct ?? 20;

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Card title="Sao lưu" extra={can('monitor.backup.run') && (
        <Popconfirm title="Sao lưu CSDL ngay bây giờ?" okText="Sao lưu" cancelText="Huỷ" onConfirm={() => run.mutate()}>
          <Button type="primary" icon={<CloudArrowUp />} loading={run.isPending} disabled={busy}>Sao lưu ngay</Button>
        </Popconfirm>
      )}>
        <Typography.Paragraph type="secondary">
          Dịch vụ sao lưu dump CSDL, nén và mã hoá AES-256 theo lịch dưới đây, sao binlog mỗi giờ (khôi phục theo thời điểm),
          giữ bản local theo số ngày của job; nếu đã cấu hình Google Drive thì đẩy bản sao lên Drive (giữ 30 bản ngày và 12 bản đầu tháng)
          và đồng bộ file đính kèm. Kiểm tra khôi phục vào CSDL tạm tự chạy 03:00 Chủ nhật. Khôi phục thật làm trên máy chủ bằng
          script <Typography.Text code>restore.sh</Typography.Text> (xác nhận 2 bước).
        </Typography.Paragraph>
        {lastOk ? (
          <Alert type="success" showIcon style={{ marginBottom: 16 }}
            message={`Bản sao lưu thành công gần nhất: ${fmtDateTime(lastOk.finished_at)} (${fmtSize(lastOk.size_bytes)})`}
            description={lastOk.remote_location ? `Đã đẩy lên ${lastOk.remote_location}` : 'Chỉ có bản local (chưa cấu hình Google Drive)'} />
        ) : data && (
          <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="Chưa có bản sao lưu thành công nào" />
        )}
        <Row gutter={16}>
          {data?.disks.map((d) => (
            <Col key={d.path} xs={24} md={12}>
              <Card size="small" title={d.label}>
                <Progress percent={Math.round(100 - d.free_pct)} status={d.free_pct < minFree ? 'exception' : 'normal'} />
                <Typography.Text type={d.free_pct < minFree ? 'danger' : 'secondary'}>
                  Còn trống {fmtSize(d.free_bytes)} / {fmtSize(d.total_bytes)} ({d.free_pct}%){d.free_pct < minFree && ` — dưới ${minFree}%`}
                </Typography.Text>
              </Card>
            </Col>
          ))}
        </Row>
      </Card>

      <Card title="Job sao lưu" size="small">
        <DataTable<Job> tableKey="backup-jobs" fillViewport={false} rowKey="id" size="small" pagination={false} dataSource={data?.jobs} loading={isFetching && !data}
          columns={[
            { title: 'Tên', dataIndex: 'name' },
            { title: 'Lịch (giờ VN)', dataIndex: 'cron', render: fmtCron },
            { title: 'Đích', dataIndex: 'target', render: (t) => (t === 'REMOTE' ? 'Local + Google Drive' : 'Local') },
            {
              title: 'Nội dung', key: 'what',
              render: (_, j) => [j.include_db && 'CSDL', j.include_files && 'File đính kèm (lên Drive)'].filter(Boolean).join(', '),
            },
            { title: 'Giữ bản local', dataIndex: 'retention_days', render: (n) => `${n} ngày` },
            { title: 'Trạng thái', dataIndex: 'is_active', render: (a) => (a ? <Tag color="green">Đang chạy</Tag> : <Tag>Tạm dừng</Tag>) },
          ]} />
      </Card>

      <Card title="Lịch sử sao lưu" size="small">
        <DataTable<Run> tableKey="backup-runs" fillViewport={false} rowKey="id" size="small" dataSource={runs} loading={isFetching && !data} pagination={{ pageSize: 20 }}
          scroll={{ x: 1100 }}
          columns={[
            { title: '#', dataIndex: 'id', width: 60 },
            { title: 'Bắt đầu', dataIndex: 'started_at', render: fmtDateTime, width: 150 },
            { title: 'Kết thúc', dataIndex: 'finished_at', render: fmtDateTime, width: 150 },
            {
              title: 'Kiểu', dataIndex: 'trigger_type', width: 130,
              render: (t, r) => (t === 'MANUAL' ? `Chạy tay${r.created_by_name ? ` (${r.created_by_name})` : ''}` : 'Theo lịch'),
            },
            {
              title: 'Trạng thái', dataIndex: 'status', width: 110,
              render: (s: Status, r) => (
                <Tooltip title={r.error}><Tag color={STATUS[s]?.color}>{STATUS[s]?.label ?? s}</Tag></Tooltip>
              ),
            },
            { title: 'Dung lượng', dataIndex: 'size_bytes', render: fmtSize, width: 100, align: 'right' },
            {
              title: 'Bản sao', key: 'where',
              render: (_, r) => r.location && (
                <Space direction="vertical" size={0}>
                  <Typography.Text type={r.file_exists ? undefined : 'secondary'} delete={!r.file_exists}>{fileName(r.location)}</Typography.Text>
                  {r.remote_location && <Typography.Text type="secondary" style={{ fontSize: 12 }}>Drive: {r.remote_location}</Typography.Text>}
                  {r.error && <Typography.Text type="danger" style={{ fontSize: 12 }}>{r.error}</Typography.Text>}
                </Space>
              ),
            },
            {
              title: 'Kiểm tra khôi phục', key: 'restore', width: 220,
              render: (_, r) => r.restore_status && (
                <Space direction="vertical" size={0}>
                  <Tag color={STATUS[r.restore_status]?.color}>{STATUS[r.restore_status]?.label}</Tag>
                  {r.restore_checked_at && <Typography.Text type="secondary" style={{ fontSize: 12 }}>{fmtDateTime(r.restore_checked_at)}</Typography.Text>}
                  {r.restore_note && <Typography.Text type={r.restore_status === 'FAILED' ? 'danger' : 'secondary'} style={{ fontSize: 12 }}>{r.restore_note}</Typography.Text>}
                </Space>
              ),
            },
            {
              title: '', key: 'act', width: 90, fixed: 'right',
              render: (_, r) => r.status === 'SUCCESS' && r.file_exists && (
                <Space>
                  {can('monitor.backup.restore') && (
                    <Tooltip title="Kiểm tra khôi phục vào CSDL tạm">
                      <Button size="small" icon={<ShieldCheck />} loading={check.isPending && check.variables === r.id}
                        disabled={['QUEUED', 'RUNNING'].includes(r.restore_status ?? '')} onClick={() => check.mutate(r.id)} />
                    </Tooltip>
                  )}
                  {can('monitor.backup.download') && (
                    <Tooltip title="Tải bản sao lưu (đã mã hoá)">
                      <Button size="small" icon={<DownloadSimple />} loading={download.isPending && download.variables?.id === r.id}
                        onClick={() => download.mutate(r)} />
                    </Tooltip>
                  )}
                </Space>
              ),
            },
          ]} />
      </Card>
    </Space>
  );
}
