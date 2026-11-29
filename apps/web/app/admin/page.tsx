import type { Metadata } from 'next'
import { Suspense } from 'react'
import AdminApp from '@/components/admin/admin-app'
import { PageLoading } from '@/components/pk/page-loading'

export const metadata: Metadata = { title: 'Admin · Parts Kart' }

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <AdminApp />
    </Suspense>
  )
}
