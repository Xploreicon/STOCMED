export type SalesDepartment = 'medicine' | 'store'
export type SalesMetric = 'units' | 'value'

export type SalesDay = {
  total_sales: number
  transaction_count: number
  item_count: number
  medicine_sales: number
  store_sales: number
  medicine_items: number
  store_items: number
}

export type SoldProduct = {
  inventory_id: string
  department: SalesDepartment
  generic_name: string | null
  brand_name: string | null
  strength: string | null
  quantity_sold: number
  revenue: number
}

export const SALES_DEPARTMENTS = {
  medicine: 'Medicines',
  store: 'Store products',
} as const

export function salesProductName(product: SoldProduct) {
  return [product.brand_name || product.generic_name || 'Unnamed product', product.strength]
    .filter(Boolean).join(' ')
}

export function summarizeSales(days: readonly SalesDay[]) {
  const totals = days.reduce((sum, day) => {
    // Money from the report is in Naira. Sum kobo to keep the department split exact.
    sum.saleKobo += Math.round(Number(day.total_sales) * 100)
    sum.medicineKobo += Math.round(Number(day.medicine_sales) * 100)
    sum.storeKobo += Math.round(Number(day.store_sales) * 100)
    sum.transactions += Number(day.transaction_count)
    sum.units += Number(day.item_count)
    sum.medicineUnits += Number(day.medicine_items)
    sum.storeUnits += Number(day.store_items)
    return sum
  }, { saleKobo: 0, medicineKobo: 0, storeKobo: 0, transactions: 0, units: 0, medicineUnits: 0, storeUnits: 0 })

  const splitKobo = totals.medicineKobo + totals.storeKobo
  const unassignedKobo = Math.max(totals.saleKobo - splitKobo, 0)
  const availableKobo = Math.max(splitKobo, totals.saleKobo)
  const shareOf = (value: number) => availableKobo > 0 ? 100 * value / availableKobo : 0
  return {
    sales: totals.saleKobo / 100,
    transactions: totals.transactions,
    units: totals.units,
    medicine: { sales: totals.medicineKobo / 100, units: totals.medicineUnits, share: shareOf(totals.medicineKobo) },
    store: { sales: totals.storeKobo / 100, units: totals.storeUnits, share: shareOf(totals.storeKobo) },
    // Two department allocations can differ from the receipt total by a kobo per daily row.
    unassignedSales: unassignedKobo > days.length ? unassignedKobo / 100 : 0,
  }
}

export function rankSoldProducts(products: readonly SoldProduct[], department: SalesDepartment | 'all', metric: SalesMetric) {
  const mainKey = metric === 'units' ? 'quantity_sold' : 'revenue'
  const tieKey = metric === 'units' ? 'revenue' : 'quantity_sold'
  return products.filter(product => department === 'all' || product.department === department)
    .sort((a, b) => Number(b[mainKey]) - Number(a[mainKey])
      || Number(b[tieKey]) - Number(a[tieKey])
      || salesProductName(a).localeCompare(salesProductName(b))
      || a.inventory_id.localeCompare(b.inventory_id))
}
