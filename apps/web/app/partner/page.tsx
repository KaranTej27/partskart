import type { Metadata } from 'next'
import { Suspense } from 'react'
import PartnerApp from '@/components/partner/partner-app'
import { PageLoading } from '@/components/pk/page-loading'

export const metadata: Metadata = { title: 'Partner app · Parts Kart' }

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <PartnerApp />
    </Suspense>
  )
}
