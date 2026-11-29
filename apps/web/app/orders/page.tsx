import type { Metadata } from 'next'
import { Suspense } from 'react'
import { OrdersApp } from '@/components/customer/account-apps'
import { PageLoading } from '@/components/pk/page-loading'

export const metadata: Metadata = { title: 'Your orders · Parts Kart' }

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <OrdersApp />
    </Suspense>
  )
}
