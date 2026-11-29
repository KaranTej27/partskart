/** The static shell every product page prerenders while its client app loads. */
export function PageLoading() {
  return (
    <div className='k-app'>
      <div className='k-row' style={{ justifyContent: 'center', padding: '96px 0', color: 'var(--k-soft)' }}>
        <span className='k-spinner' aria-hidden='true' />
        <span>Loading</span>
      </div>
    </div>
  )
}
