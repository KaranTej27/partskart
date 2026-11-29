import type { Metadata } from 'next'
import { Suspense } from 'react'
import DemoApp from '@/components/demo/demo-app'
import { PageLoading } from '@/components/pk/page-loading'

export const metadata: Metadata = { title: 'Local demo · Parts Kart' }

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <DemoApp />
    </Suspense>
  )
}
