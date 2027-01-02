import { useEffect, useState } from 'react';
import { App } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { api, problemOf } from './client';

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}

export interface LookupValue {
  id: number;
  type_id: number;
  code: string;
  name: string;
  text_color: string | null;
  bg_color: string | null;
  sort_order: number;
  is_system: boolean;
  is_active: boolean;
}

/** Toàn bộ danh mục dùng chung (nhóm theo mã loại), cache 5 phút. */
export function useLookups() {
  return useQuery({
    queryKey: ['lookups'],
    queryFn: async () => (await api.get<Record<string, LookupValue[]>>('/lookups')).data,
    staleTime: 5 * 60_000,
  });
}

export interface OptionItem {
  id: number;
  code: string;
  name?: string;
  text_color?: string | null;
  bg_color?: string | null;
  parent_id?: number | null;
  [k: string]: unknown;
}

/** Đường dẫn lấy danh sách chọn theo khoá danh mục. */
export function optionsUrl(key: string): string {
  switch (key) {
    case 'users':
      return '/options/users';
    case 'partners':
      return '/options/partners';
    case 'gl-accounts':
      return '/options/gl-accounts';
    case 'price-lists':
      return '/options/price-lists';
    case 'variants':
      return '/options/variants';
    case 'cash-accounts':
      return '/cash-accounts/options';
    default:
      return `/catalogs/${key}/options`;
  }
}

export function useOptions(key: string | undefined, params?: Record<string, unknown>) {
  return useQuery({
    queryKey: ['options', key, params],
    enabled: !!key,
    queryFn: async () => (await api.get<{ items: OptionItem[] }>(optionsUrl(key!), { params })).data.items,
    staleTime: 60_000,
  });
}

/** Danh sách có phân trang + bộ lọc phía máy chủ. */
export function usePaged<T>(url: string, params: Record<string, unknown>, enabled = true) {
  const { message } = App.useApp();
  const query = useQuery({
    queryKey: ['paged', url, params],
    enabled,
    queryFn: async () => (await api.get<Paged<T>>(url, { params: clean(params) })).data,
    placeholderData: (prev) => prev,
  });
  const condErr = params.conditions && query.error ? problemOf(query.error).errors?.conditions?.[0] : undefined;
  const sortErr = params.sort && query.error ? problemOf(query.error).errors?.sort?.[0] : undefined;
  useEffect(() => {
    if (condErr) message.error(condErr);
    else if (sortErr) message.error(sortErr);
  }, [condErr, sortErr, query.errorUpdatedAt, message]);
  return query;
}

export interface CursorPaged<T> {
  items: T[];
  next_cursor: number | null;
}

/**
 * Danh sách phân trang theo con trỏ (keyset, không có tổng): giữ các con trỏ đã đi qua để bấm Trước / Sau.
 * Đổi `url` hoặc `params` (bộ lọc, số dòng / trang) thì về trang đầu.
 * `cursorParam`: tên tham số con trỏ (`before` cho danh sách mới nhất trước, `after` cho sổ sắp tăng dần);
 * `E`: các trường thêm của phản hồi (vd tồn đầu / cuối kỳ).
 */
export function useCursorPaged<T, E = object>(
  url: string,
  params: Record<string, unknown>,
  opts: { cursorParam?: string; enabled?: boolean } = {},
) {
  const { cursorParam = 'before', enabled = true } = opts;
  const key = JSON.stringify([url, clean(params)]);
  const [nav, setNav] = useState<{ key: string; cursors: number[] }>({ key, cursors: [] });
  const cursors = nav.key === key ? nav.cursors : [];
  const cursor = cursors[cursors.length - 1];
  const query = useQuery({
    queryKey: ['cursor', url, key, cursor],
    enabled,
    queryFn: async () =>
      (await api.get<CursorPaged<T> & E>(url, { params: clean({ ...params, [cursorParam]: cursor }) })).data,
    placeholderData: (prev) => prev,
  });
  const next = query.data?.next_cursor;
  return {
    ...query,
    pageNo: cursors.length + 1,
    prev: cursors.length ? () => setNav({ key, cursors: cursors.slice(0, -1) }) : undefined,
    next: next ? () => setNav({ key, cursors: [...cursors, next] }) : undefined,
  };
}

/** Tải hết các trang của một sổ keyset (dùng khi in); phần đầu (số dư đầu / cuối kỳ...) lấy từ trang đầu. */
export async function fetchAllCursor<T, E = object>(url: string, params: Record<string, unknown>, cursorParam = 'after') {
  const items: T[] = [];
  let first: (CursorPaged<T> & E) | undefined;
  let cursor: number | null = null;
  do {
    const d: CursorPaged<T> & E = (await api.get<CursorPaged<T> & E>(url, {
      params: clean({ ...params, page_size: 500, [cursorParam]: cursor }),
    })).data;
    first ??= d;
    items.push(...d.items);
    cursor = d.next_cursor;
  } while (cursor);
  return { ...first!, items, next_cursor: null };
}

function clean(params: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''));
}

export interface CompanyInfo {
  name: string;
  tax_code: string;
  address: string;
  phone: string;
  email: string;
  logo_url: string | null;
}

/** Thông tin công ty (Cấu hình hệ thống) cho phần đầu chứng từ in, cache 5 phút. */
export function useCompany() {
  return useQuery({
    queryKey: ['company'],
    queryFn: async () => (await api.get<CompanyInfo>('/settings/company')).data,
    staleTime: 5 * 60_000,
  });
}
