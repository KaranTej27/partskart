'use client'

/** Phone number and one-time code, the same for every role. */

import { useState, type FormEvent } from 'react'
import { api, useAction } from '@/lib/client/api'
import { Btn, ErrorNote, Field, LocalNote } from './ui'

type Realm = 'customer' | 'shop' | 'rider' | 'admin'
export type Suggestion = { label: string; phone: string }

export function Login({
  realm, title, lede, suggestions, onDone
}: {
  realm: Realm
  title: string
  lede?: string
  suggestions?: Suggestion[]
  onDone: () => void
}) {
  const [phone, setPhone] = useState('')
  const [step, setStep] = useState<'phone' | 'code'>('phone')
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [known, setKnown] = useState(true)
  const [localCode, setLocalCode] = useState<string | null>(null)
  const { busy, error, run, clearError } = useAction()

  const send = (number = phone) =>
    run('send', async () => {
      const out = await api<{ known: boolean; localCode?: string }>('/auth/otp', { phone: number, realm })
      setPhone(number)
      setKnown(out.known)
      setLocalCode(out.localCode ?? null)
      setCode('')
      setStep('code')
    })

  const verify = (value = code) =>
    run('verify', async () => {
      await api('/auth/verify', { phone, code: value, realm, name })
      onDone()
    })

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (step === 'phone') send()
    else verify()
  }

  return (
    <form className='k-stack' onSubmit={submit} noValidate>
      <div className='k-stack' style={{ gap: 8 }}>
        <h1 className='k-h1'>{title}</h1>
        {lede ? <p className='k-lede'>{lede}</p> : null}
      </div>

      {step === 'phone' ? (
        <>
          <Field label='Mobile number' hint='We text you a 6 digit code. No password.'>
            <input
              className='k-input' inputMode='numeric' autoComplete='tel-national' placeholder='10 digit number' maxLength={10}
              value={phone} onChange={e => { setPhone(e.target.value.replace(/\D/g, '')); clearError() }}
            />
          </Field>
          <ErrorNote>{error}</ErrorNote>
          <Btn type='submit' busy={busy === 'send'} disabled={phone.length !== 10}>Send code</Btn>
          {suggestions?.length ? (
            <LocalNote>
              <p style={{ marginBottom: 10 }}><b>Local build.</b> These demo accounts are seeded. Pick one to fill the number in.</p>
              <div className='k-row' style={{ gap: 8 }}>
                {suggestions.map(s => (
                  <button key={s.phone} type='button' className='k-chip k-chip--btn' onClick={() => send(s.phone)}>
                    {s.label}
                  </button>
                ))}
              </div>
            </LocalNote>
          ) : null}
        </>
      ) : (
        <>
          <p className='k-soft'>
            Code sent to <span className='k-num'>+91 {phone}</span>.{' '}
            <button type='button' className='k-link' onClick={() => { setStep('phone'); clearError() }}>Change number</button>
          </p>
          {realm === 'customer' && !known ? (
            <Field label='Your name'>
              <input className='k-input' autoComplete='name' value={name} onChange={e => setName(e.target.value)} placeholder='Name for your orders' />
            </Field>
          ) : null}
          <Field label='6 digit code'>
            <input
              className='k-input k-code' inputMode='numeric' autoComplete='one-time-code' maxLength={6} autoFocus
              value={code} onChange={e => { setCode(e.target.value.replace(/\D/g, '')); clearError() }}
            />
          </Field>
          {localCode ? (
            <LocalNote>
              <b>Local build.</b> No SMS provider is attached, so the code is shown here: <span className='k-num'>{localCode}</span>.{' '}
              <button type='button' className='k-link' onClick={() => { setCode(localCode); verify(localCode) }}>Use it</button>
            </LocalNote>
          ) : null}
          <ErrorNote>{error}</ErrorNote>
          <Btn type='submit' busy={busy === 'verify'} disabled={code.length !== 6}>Sign in</Btn>
          <button type='button' className='k-link k-small' style={{ alignSelf: 'flex-start' }} onClick={() => send()}>Send a new code</button>
        </>
      )}
    </form>
  )
}
