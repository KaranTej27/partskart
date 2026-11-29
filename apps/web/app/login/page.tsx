import type { Metadata } from 'next'
import { Suspense } from 'react'
import { LoginApp } from '@/components/customer/account-apps'
import { PageLoading } from '@/components/pk/page-loading'

export const metadata: Metadata = { title: 'Sign in · Parts Kart' }

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <LoginApp />
    </Suspense>
  )
}
