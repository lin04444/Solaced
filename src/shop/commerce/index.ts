import { useStore } from '../../lib/store'
import { serviceClient, unavailableClient, type CommerceClient } from './client'
import { sandboxActive, sandboxClient } from './sandbox'

/** The commerce client in effect: the dev sandbox, a configured service, or none. */
export function commerce(): CommerceClient {
  if (sandboxActive()) return sandboxClient
  const url = useStore.getState().settings.store.commerceUrl
  if (url && /^https:\/\//.test(url)) return serviceClient(url)
  return unavailableClient
}
