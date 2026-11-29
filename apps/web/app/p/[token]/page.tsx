import type { Metadata } from 'next'
import { Suspense } from 'react'
import SmsPingApp from '@/components/partner/sms-ping-app'
import { PageLoading } from '@/components/pk/page-loading'

export const metadata: Metadata = { title: 'Ping · Parts Kart' }

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <SmsPingApp />
    </Suspense>
  )
}
