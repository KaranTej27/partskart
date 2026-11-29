import type { ReactNode } from 'react'

/** One admin screen: a heading, one line on what it is for, and the content. */
export const Section = ({ title, lede, aside, children }: { title: string; lede?: string; aside?: ReactNode; children: ReactNode }) => (
  <section className='k-stack k-stack--lg'>
    <div className='k-row k-row--between k-row--top'>
      <div className='k-stack' style={{ gap: 6 }}>
        <h1 className='k-h1'>{title}</h1>
        {lede ? <p className='k-lede'>{lede}</p> : null}
      </div>
      {aside}
    </div>
    {children}
  </section>
)
