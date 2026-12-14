import { api } from '@/api/client';
import { optionsUrl } from '@/api/hooks';

export interface VariantOption {
  id: number;
  code: string;
  name: string;
  image_thumb_url?: string | null;
  tracking_type: 'NONE' | 'LOT' | 'SERIAL';
  purchase_tax_rate_id: number | null;
  sale_tax_rate_id: number | null;
  units: {
    unit_id: number; name: string; factor: string; is_base: number; is_default_purchase: number; is_default_sale: number;
  }[] | null;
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
