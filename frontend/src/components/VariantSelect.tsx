import { useState } from 'react';
import { Select } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { optionsUrl } from '@/api/hooks';

export interface VariantOption {
  id: number;
  code: string;
  name: string;
  tracking_type: 'NONE' | 'LOT' | 'SERIAL';
  purchase_tax_rate_id: number | null;
  sale_tax_rate_id: number | null;
  units: {
    unit_id: number; name: string; factor: string; is_base: number; is_default_purchase: number; is_default_sale: number;
  }[] | null;
}

/** Tìm SKU theo mã / tên / barcode (gõ để tìm trên máy chủ). */
export function useVariantOptions(q: string, ids: number[], enabled = true) {
  return useQuery({
    enabled,
    queryKey: ['variant-options', q, ids.join(',')],
    queryFn: async () => (await api.get<{ items: VariantOption[] }>(optionsUrl('variants'), {
      params: { q: q || undefined, ids: ids.join(',') || undefined },
    })).data.items,
    staleTime: 60_000,
    placeholderData: (prev) => prev,
  });
}

/** Lấy thông tin (ĐVT, kiểu theo dõi) của các SKU đã có trên chứng từ khi mở để sửa. */
export async function fetchVariants(ids: number[]): Promise<VariantOption[]> {
  // Chia lô để URL không quá dài với chứng từ / bảng giá nhiều dòng.
  const out: VariantOption[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const items = (await api.get<{ items: VariantOption[] }>(optionsUrl('variants'), { params: { ids: chunk.join(',') } })).data.items;
    out.push(...items.filter((o) => chunk.includes(o.id)));
  }
  return out;
}

export function VariantSelect({ value, onChange, onPicked, width = 380, label }: {
  value?: number;
  onChange?: (v: number) => void;
  onPicked: (v: VariantOption) => void;
  width?: number;
  /** Nhãn sẵn có của SKU đang chọn: có thì chỉ tải danh sách khi mở ô chọn (form nhiều dòng như bảng giá). */
  label?: string;
}) {
  const [q, setQ] = useState('');
  const [opened, setOpened] = useState(false);
  const lazy = label !== undefined && value !== undefined && !opened && !q;
  const { data, isFetching } = useVariantOptions(q, value ? [value] : [], !lazy);
  return (
    <Select
      showSearch
      value={value}
      filterOption={false}
      onSearch={setQ}
      onDropdownVisibleChange={(o) => { if (o) setOpened(true); }}
      loading={isFetching}
      placeholder="Gõ SKU / tên / barcode"
      style={{ width }}
      onChange={(v) => {
        onChange?.(v);
        const picked = data?.find((x) => x.id === v);
        if (picked) onPicked(picked);
      }}
      options={lazy ? [{ value: value!, label }] : (data ?? []).map((v) => ({ value: v.id, label: `${v.code} - ${v.name}` }))}
    />
  );
}
