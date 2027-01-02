import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';

export type FieldKind = 'text' | 'number' | 'date' | 'bool' | 'option' | 'ref';

export interface FilterField {
  key: string;
  label: string;
  nullable: boolean;
  kind: FieldKind;
  options?: { value: string | number; label: string }[];
  catalog?: string;
  params?: Record<string, unknown>;
}

export interface ListFilterMeta {
  fields: FilterField[];
  sorts: string[];
}

/**
 * Tải cấu hình bộ lọc nâng cao (`fields`) và danh sách cột được phép sắp xếp (`sorts`)
 * của một phân hệ. Dùng chung `queryKey` giữa `DataTable` và `ListFilterTools` để không tải hai lần.
 */
export function useListFilterMeta(module: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ['list-filters', module],
    enabled: Boolean(module) && enabled,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<ListFilterMeta> => {
      const { data } = await api.get<{ fields?: FilterField[]; sorts?: string[] }>(`/list-filters/${module}`);
      return {
        fields: data.fields ?? [],
        sorts: data.sorts ?? [],
      };
    },
  });
}
