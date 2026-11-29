import type { Metadata } from 'next'
import { Suspense } from 'react'
import OrderApp from '@/components/customer/order-app'
import { PageLoading } from '@/components/pk/page-loading'

export const metadata: Metadata = { title: 'Your order · Parts Kart' }

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <OrderApp />
    </Suspense>
  )
}
