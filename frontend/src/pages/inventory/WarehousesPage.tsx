import CatalogPage from '@/pages/admin/CatalogPage';

/** Kho: mở rộng từng dòng để quản lý vị trí (mã vị trí phẳng, duy nhất trong kho). */
export default function WarehousesPage() {
  return (
    <CatalogPage
      catalogKey="warehouses"
      title="Kho & vị trí kho"
      expandable={(row) => (
        <div className="miho-tree-indent">
          <CatalogPage catalogKey="warehouse-locations" fixed={{ warehouse_id: row.id }} compact />
        </div>
      )}
    />
  );
}
