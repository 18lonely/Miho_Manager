import CatalogPage from '@/pages/admin/CatalogPage';

/** Kho: mở rộng từng dòng để quản lý vị trí (mã vị trí phẳng, duy nhất trong kho). */
export default function WarehousesPage() {
  return (
    <CatalogPage
      catalogKey="warehouses"
      title="Kho & vị trí kho"
      expandable={(row) => (
        <div style={{ padding: '4px 0 4px 24px' }}>
          <CatalogPage catalogKey="warehouse-locations" fixed={{ warehouse_id: row.id }} compact />
        </div>
      )}
    />
  );
}
