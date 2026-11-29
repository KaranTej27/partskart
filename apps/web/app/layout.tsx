import type { Metadata, Viewport } from 'next'
import { Geist_Mono, Onest } from 'next/font/google'
import './globals.css'
// scroll-craft's engine stylesheet, unchanged, then the page's own tokens and markup styles.
import './scrollcraft.css'
import './site.css'
// The product screens behind the landing page.
import './app.css'

// Display and text: 400 for body, 500 for headings and buttons, 600 for labels.
const onest = Onest({
  variable: '--font-onest',
  subsets: ['latin'],
  weight: ['400', '500', '600']
})

// Catalogue labels and settings.
const mono = Geist_Mono({
  variable: '--font-pk-mono',
  subsets: ['latin'],
  weight: ['400']
})

export const metadata: Metadata = {
  title: 'Parts Kart · Car and bike spare parts in about an hour',
  description:
    'Spare parts for your car or bike from shops near you, delivered in about an hour. Scroll the engine apart to see which parts are in the launch catalogue.'
}

export const viewport: Viewport = {
  themeColor: '#f3f3f3'
}

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang='en-IN' className={`${onest.variable} ${mono.variable} antialiased`}>
      <body>{children}</body>
    </html>
  )
}
