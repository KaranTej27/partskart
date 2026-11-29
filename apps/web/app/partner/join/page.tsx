import type { Metadata } from 'next'
import { Suspense } from 'react'
import JoinApp from '@/components/partner/join-app'
import { PageLoading } from '@/components/pk/page-loading'

export const metadata: Metadata = { title: 'List your shop · Parts Kart' }

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <JoinApp />
    </Suspense>
  )
}
