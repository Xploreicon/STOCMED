import { describe, expect, it } from 'vitest'
import { rankSoldProducts, salesProductName, summarizeSales, type SalesDay, type SoldProduct } from '@/lib/pharmacy-sales-analysis'

const firstDay: SalesDay = {
  total_sales: 1500.1, transaction_count: 2, item_count: 9, medicine_sales: 900.1, store_sales: 600,
  medicine_items: 4, store_items: 5,
}
const products: SoldProduct[] = [
  { inventory_id: 'a', department: 'medicine', generic_name: 'Medicine A', brand_name: null, strength: '5 mg', quantity_sold: 5, revenue: 600 },
  { inventory_id: 'b', department: 'medicine', generic_name: 'Medicine B', brand_name: 'Brand B', strength: null, quantity_sold: 3, revenue: 800 },
  { inventory_id: 'c', department: 'store', generic_name: 'Soap', brand_name: null, strength: null, quantity_sold: 9, revenue: 700 },
]

describe('pharmacy sales analysis', () => {
  it('adds the discounted daily totals and both departments using kobo', () => {
    const result = summarizeSales([firstDay, {
      ...firstDay, total_sales: 499.9, medicine_sales: 299.9, store_sales: 200, transaction_count: 1,
      item_count: 5, medicine_items: 3, store_items: 2,
    }])
    expect(result).toEqual({
      sales: 2000, transactions: 3, units: 14, unassignedSales: 0,
      medicine: { sales: 1200, units: 7, share: 60 },
      store: { sales: 800, units: 7, share: 40 },
    })
  })

  it('shows material sales without a recorded department and no share for empty reports', () => {
    const gap = summarizeSales([{ ...firstDay, total_sales: 2000, medicine_sales: 900 }])
    expect(gap.unassignedSales).toBe(500)
    expect(gap.medicine.share).toBe(45)
    expect(summarizeSales([]).medicine.share).toBe(0)
  })

  it('ranks each department by sale value or units without changing the report order', () => {
    expect(rankSoldProducts(products, 'all', 'units').map(item => item.inventory_id)).toEqual(['c', 'a', 'b'])
    expect(rankSoldProducts(products, 'medicine', 'value').map(item => item.inventory_id)).toEqual(['b', 'a'])
    expect(rankSoldProducts(products, 'store', 'units').map(item => item.inventory_id)).toEqual(['c'])
    expect(products.map(item => item.inventory_id)).toEqual(['a', 'b', 'c'])
    expect(salesProductName(products[1])).toBe('Brand B')
  })
})
