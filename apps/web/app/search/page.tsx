import type { Metadata } from 'next'
import { Suspense } from 'react'
import SearchApp from '@/components/customer/search-app'
import { PageLoading } from '@/components/pk/page-loading'

export const metadata: Metadata = { title: 'Find a part · Parts Kart' }

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <SearchApp />
    </Suspense>
  )
}
