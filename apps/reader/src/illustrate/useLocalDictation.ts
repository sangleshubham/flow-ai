import { useLayoutEffect, useRef, useState } from 'react'

// The DOM library includes speech results, but not the on-device recognition API.
interface Recognition {
  lang: string
  continuous: boolean
  processLocally: boolean
  onresult: (event: {
    resultIndex: number
    results: SpeechRecognitionResultList
  }) => void
  onerror: () => void
  onend: () => void
  start(): void
  stop(): void
  abort(): void
}

interface RecognitionConstructor {
  new (): Recognition
  available(options: {
    langs: string[]
    processLocally: true
    quality: 'dictation'
  }): Promise<string>
}

function deviceSpeech() {
  // Headless Chromium 153 advertises local speech, but available() crashes
  // the renderer before a rejected promise can be handled. A desktop UA
  // override can leave the shell identifiable only through client hints.
  const { userAgentData } = navigator as Navigator & {
    userAgentData?: { brands: { brand: string }[] }
  }
  if (
    navigator.userAgent.includes('HeadlessChrome/') ||
    userAgentData?.brands.some(({ brand }) => brand === 'HeadlessChrome')
  )
    return undefined
  const browser = window as Window & {
    SpeechRecognition?: RecognitionConstructor
    webkitSpeechRecognition?: RecognitionConstructor
  }
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition
}

type State = 'pending' | 'ready' | 'unavailable' | 'listening' | 'stopping'

export function useLocalDictation(
  draft: string,
  onDraft: (text: string) => void,
  limit: number,
) {
  const [state, setState] = useState<State>('pending')
  const active = useRef<Recognition>()
  const latest = useRef({ draft, onDraft })
  useLayoutEffect(() => {
    latest.current = { draft, onDraft }
  }, [draft, onDraft])

  // Probe installed packs only. Never trigger a download or request mic access here.
  const Speech = deviceSpeech()
  const language = navigator.language
  useLayoutEffect(() => {
    let mounted = true
    async function probe() {
      if (!Speech?.available || !('processLocally' in Speech.prototype))
        return false
      return (
        (await Speech.available({
          langs: [language],
          processLocally: true,
          quality: 'dictation',
        })) === 'available'
      )
    }
    void probe()
      .catch(() => false)
      .then((ok) => {
        if (mounted) setState(ok ? 'ready' : 'unavailable')
      })
    const cancel = () => {
      const mic = active.current
      if (!mic) return
      active.current = undefined
      mic.abort()
      if (mounted) setState('ready')
    }
    const visibility = () => {
      if (document.hidden) cancel()
    }
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', cancel)
    return () => {
      mounted = false
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pagehide', cancel)
      cancel()
    }
  }, [Speech, language])

  function start() {
    if (!Speech || state !== 'ready' || active.current || document.hidden)
      return
    try {
      const mic = new Speech()
      mic.processLocally = true
      if (!mic.processLocally) {
        setState('unavailable')
        return
      }
      mic.lang = language
      mic.continuous = true
      mic.onresult = ({ resultIndex, results }) => {
        if (mic !== active.current) return
        const { draft, onDraft } = latest.current
        let text = draft
        for (let i = resultIndex; i < results.length; i++) {
          const result = results[i]
          if (result?.isFinal && result[0]) {
            text +=
              (text && !/\s$/.test(text) ? ' ' : '') +
              result[0].transcript.trim()
          }
        }
        if (text === draft) return
        latest.current.draft = text.slice(0, limit)
        onDraft(latest.current.draft)
        if (text.length >= limit) stop()
      }
      mic.onend = () => {
        if (mic !== active.current) return
        active.current = undefined
        setState('ready')
      }
      mic.onerror = () => {
        if (mic !== active.current) return
        active.current = undefined
        mic.abort()
        setState('unavailable')
      }
      active.current = mic
      setState('listening')
      mic.start()
    } catch {
      active.current = undefined
      setState('unavailable')
    }
  }

  function stop() {
    // Unlike navigation, an explicit Stop should deliver the final utterance.
    if (!active.current) return
    setState('stopping')
    active.current.stop()
  }

  return { state, start, stop }
}
