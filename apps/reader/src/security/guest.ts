// A browser-session preference only. Never use it to authorize API requests.
export const GUEST_COOKIE = 'flow_guest'
export const CLEAR_GUEST = `${GUEST_COOKIE}=; Path=/; SameSite=Lax; Max-Age=0`

// Remember which sign-in option the login page offered, including offline-only installs.
export type GuestMode = 'chatgpt' | 'password' | 'local'

export function guestMode(value: string | undefined): GuestMode | null {
  return value === 'chatgpt' || value === 'password' || value === 'local'
    ? value
    : null
}
