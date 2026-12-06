'use client'

import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  rankSoldProducts, salesProductName, SALES_DEPARTMENTS, summarizeSales,
  type SalesDay, type SalesDepartment, type SalesMetric, type SoldProduct,
} from '@/lib/pharmacy-sales-analysis'

const money = new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 2, minimumFractionDigits: 0 })
const number = new Intl.NumberFormat('en-NG')
const percent = new Intl.NumberFormat('en-NG', { maximumFractionDigits: 1 })
const departments = ['medicine', 'store'] as const
const rankingOptions = [{ key: 'units', label: 'By units sold' }, { key: 'value', label: 'By sales value' }] as const
const filters = [{ key: 'all', label: 'All products' }, ...departments.map(key => ({ key, label: SALES_DEPARTMENTS[key] }))] as const
const topLimit = 8

export function PharmacySalesAnalysis({ dailySales, products }: { dailySales: SalesDay[]; products: SoldProduct[] }) {
  const [department, setDepartment] = useState<SalesDepartment | 'all'>('all')
  const [metric, setMetric] = useState<SalesMetric>('value')
  const [showAll, setShowAll] = useState(false)
  const totals = useMemo(() => summarizeSales(dailySales), [dailySales])
  const ranked = useMemo(() => rankSoldProducts(products, department, metric), [products, department, metric])
  const visibleProducts = showAll ? ranked : ranked.slice(0, topLimit)

  if (!totals.transactions) return <p className="rounded-card border border-border py-10 text-center text-ink-muted">No completed sales in this period.</p>

  return (
    <section className="min-w-0 space-y-6" aria-label="Sales analysis">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {[
          { title: 'Total sales', value: money.format(totals.sales) },
          { title: 'Transactions', value: number.format(totals.transactions) },
          { title: 'Units sold', value: number.format(totals.units) },
        ].map(item => (
          <div className="min-w-0 rounded-card border border-border bg-card p-4" key={item.title}>
            <p className="text-sm font-medium text-ink-muted">{item.title}</p>
            <p className="mt-1 break-words text-xl font-semibold tabular-nums text-ink sm:text-2xl">{item.value}</p>
          </div>
        ))}
      </div>
      <section className="rounded-card border border-border bg-card p-4 sm:p-5" aria-labelledby="sales-department-heading">
        <h2 id="sales-department-heading" className="text-lg font-semibold text-ink">Sales by department</h2>
        {totals.sales > 0 && (
          <div className="mt-4 flex h-2 overflow-hidden rounded-full bg-surface" aria-hidden="true">
            <div className="bg-primary" style={{ width: totals.medicine.share + '%' }} />
            <div className="bg-teal-600" style={{ width: totals.store.share + '%' }} />
          </div>
        )}
        <dl className="mt-4 grid gap-4 sm:grid-cols-2">
          {departments.map(key => (
            <div key={key} className="flex min-w-0 items-start gap-3">
              <span className={'mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ' + (key === 'medicine' ? 'bg-primary' : 'bg-teal-600')} aria-hidden="true" />
              <div className="min-w-0">
                <dt className="text-sm font-medium text-ink-muted">{SALES_DEPARTMENTS[key]}</dt>
                <dd className="text-xl font-semibold tabular-nums text-ink">{money.format(totals[key].sales)}</dd>
                <dd className="flex flex-wrap gap-x-2 text-sm text-ink-muted">
                  {totals.sales > 0 && <span>{percent.format(totals[key].share)}% of sales</span>}
                  <span>{number.format(totals[key].units)} units sold</span>
                </dd>
              </div>
            </div>
          ))}
        </dl>
        {totals.unassignedSales > 0 && <p className="mt-3 text-sm text-ink-muted">{money.format(totals.unassignedSales)} has no recorded department.</p>}
      </section>
      <section className="min-w-0 rounded-card border border-border bg-card p-4 sm:p-5" aria-labelledby="top-products-heading">
        <h2 id="top-products-heading" className="text-lg font-semibold text-ink">Top products</h2>
        <p className="mt-1 text-sm text-ink-muted">Product sales use item prices before receipt-wide discounts.</p>
        <div className="my-4 flex flex-wrap gap-3">
          <div role="group" aria-label="Department" className="flex flex-wrap gap-2">
            {filters.map(filter => <Button key={filter.key} type="button" variant={department === filter.key ? 'default' : 'outline'} size="sm" aria-pressed={department === filter.key} onClick={() => { setDepartment(filter.key); setShowAll(false) }}>{filter.label}</Button>)}
          </div>
          <div role="group" aria-label="Rank products" className="flex flex-wrap gap-2">
            {rankingOptions.map(option => <Button key={option.key} type="button" variant={metric === option.key ? 'default' : 'outline'} size="sm" aria-pressed={metric === option.key} onClick={() => setMetric(option.key)}>{option.label}</Button>)}
          </div>
        </div>
        {visibleProducts.length ? (
          <table className="w-full table-fixed text-left text-sm">
            <thead className="border-b border-border text-xs text-ink-muted">
              <tr><th scope="col" className="w-[46%] py-2 pr-2 font-medium">Product</th><th scope="col" className="w-[20%] py-2 pr-2 text-right font-medium">Units sold</th><th scope="col" className="py-2 text-right font-medium">Sales value</th></tr>
            </thead>
            <tbody className="divide-y divide-border">
              {visibleProducts.map(product => (
                <tr key={product.inventory_id}>
                  <th scope="row" className="break-words py-3 pr-2 font-medium text-ink">{salesProductName(product)}<span className="block text-xs font-normal text-ink-muted">{SALES_DEPARTMENTS[product.department]}</span></th>
                  <td className="break-words py-3 pr-2 text-right tabular-nums">{number.format(product.quantity_sold)}</td>
                  <td className="break-words py-3 text-right font-medium tabular-nums">{money.format(product.revenue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="py-5 text-sm text-ink-muted">No product sales recorded for this selection.</p>}
        {ranked.length > topLimit && <Button className="mt-3" type="button" variant="outline" size="sm" aria-expanded={showAll} onClick={() => setShowAll(current => !current)}>{showAll ? 'Show top products' : 'Show all products'}</Button>}
      </section>
    </section>
  )
}
