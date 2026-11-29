import type { Metadata } from 'next'
import { Suspense } from 'react'
import CheckApp from '@/components/customer/check-app'
import { PageLoading } from '@/components/pk/page-loading'

export const metadata: Metadata = { title: 'Checking shops · Parts Kart' }

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <CheckApp />
    </Suspense>
  )
}
