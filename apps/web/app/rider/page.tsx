import type { Metadata } from 'next'
import { Suspense } from 'react'
import { RiderApp } from '@/components/rider/rider-apps'
import { PageLoading } from '@/components/pk/page-loading'

export const metadata: Metadata = { title: 'Rider · Parts Kart' }

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <RiderApp />
    </Suspense>
  )
}
