import type { Metadata } from 'next'
import { Suspense } from 'react'
import { RequestApp } from '@/components/customer/account-apps'
import { PageLoading } from '@/components/pk/page-loading'

export const metadata: Metadata = { title: 'Request a part · Parts Kart' }

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <RequestApp />
    </Suspense>
  )
}
