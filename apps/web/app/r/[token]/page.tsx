import type { Metadata } from 'next'
import { Suspense } from 'react'
import { JobApp } from '@/components/rider/rider-apps'
import { PageLoading } from '@/components/pk/page-loading'

export const metadata: Metadata = { title: 'Rider job · Parts Kart' }

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <JobApp />
    </Suspense>
  )
}
