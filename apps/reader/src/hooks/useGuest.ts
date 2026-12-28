import { createContext, useContext, useEffect, useState } from 'react'

import { GUEST_COOKIE, type GuestMode, guestMode } from '../security/guest'

export const GuestContext = createContext<GuestMode | null>(null)
export const useGuest = () => useContext(GuestContext)

// Static pages hydrate before the cookie is known. Keep Illustrate unmounted
// until the preference has been read, even if it was open on the last visit.
export function useGuestPreference() {
  const [guest, setGuest] = useState<GuestMode | null>()
  useEffect(() => {
    const prefix = GUEST_COOKIE + '='
    const cookie = document.cookie
      .split(/;\s*/)
      .find((c) => c.startsWith(prefix))
    setGuest(guestMode(cookie?.slice(prefix.length)))
  }, [])
  return guest
}
