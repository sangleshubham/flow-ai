// Sign in with each visitor’s own ChatGPT account (ADR 0055).
import type { GetServerSideProps } from 'next'
import Head from 'next/head'
import { FiArrowUpRight, FiArrowRight, FiGithub } from 'react-icons/fi'

import { FlowLogo } from '../components/FlowLogo'
import { MIN_PASSWORD_LENGTH, safeNext } from '../security/login'
import { getIllusServer } from '../server/llm'

interface Props {
  desktopOrigin: string | null
  chatgpt: boolean
  password: boolean
  next: string
  error: string | null
  open: boolean
  sourceUrl: string
}

const ERRORS: Record<string, string> = {
  password: 'Wrong password.',
  busy: 'Too many attempts. Wait a minute and try again.',
  config: 'Login is not configured on this server. See docs/deploy.md.',
}

export default function Login({
  desktopOrigin,
  chatgpt,
  password,
  next,
  error,
  open,
  sourceUrl,
}: Props) {
  return (
    <main className="welcome">
      <Head>
        <title>Sign in | Flow AI</title>
        <meta name="robots" content="noindex" />
      </Head>
      <div className="welcome-content">
        <FlowLogo className="flow-logo" />
        <section>
          <h1>
            See what
            <br />
            you <em>read.</em>
          </h1>
          <p className="welcome-intro">
            Open an EPUB and explore the ideas on each page with interactive
            diagrams and animations.
          </p>
          {error && <p role="alert">{ERRORS[error] ?? 'Sign-in failed.'}</p>}
          {chatgpt && (
            <a
              href={`/auth/chatgpt/start?next=${encodeURIComponent(next)}`}
              className="flow-button"
            >
              Continue with ChatGPT <FiArrowRight size={19} />
            </a>
          )}
          {open && chatgpt && (
            <p className="welcome-note">Illustrations use your ChatGPT plan.</p>
          )}
          {chatgpt && desktopOrigin && (
            <details className="welcome-helper">
              <summary>Sign in without pasting a URL</summary>
              <p>
                On your computer,{' '}
                <a download href="/flow-signin.mjs">
                  download the helper
                </a>{' '}
                once. With Node.js installed, run this command in the download
                folder.
              </p>
              <code>node flow-signin.mjs {desktopOrigin}</code>
              <p>
                Approve access in the browser that opens. You’ll return to your
                library automatically.
              </p>
            </details>
          )}
          {password && (
            <form method="post" action="/api/login">
              <input type="hidden" name="next" value={next} />
              <label>
                Password
                <input
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  autoFocus={!chatgpt}
                />
              </label>
              <button type="submit" className="flow-button">
                Continue with password
              </button>
            </form>
          )}
          {!chatgpt && !password && (
            <p className="welcome-note">{ERRORS.config}</p>
          )}
        </section>
        <footer>
          <a href={sourceUrl} rel="noopener noreferrer">
            <FiGithub size={16} /> Source code <FiArrowUpRight />
          </a>
        </footer>
      </div>
      <div className="welcome-art" aria-hidden="true" />
    </main>
  )
}

export const getServerSideProps: GetServerSideProps<Props> = async ({
  query,
  req,
  res,
}) => {
  res.setHeader('Cache-Control', 'no-store')
  const env = process.env
  const secret = (env.ILLUS_SESSION_SECRET?.length ?? 0) >= 32
  let owner = !!env.ILLUS_ALLOWED_ACCOUNT_ID?.trim()
  const next = safeNext(query.next)
  let desktopOrigin: string | null = null
  if (secret) {
    try {
      const server = await getIllusServer()
      if (
        server.sessions.verify(req.headers.cookie) &&
        (server.access === 'open' || owner)
      ) {
        // Only resume reader pages. Never redirect a signed-in visitor back to login.
        const destination = /^\/(?:[a-z]{2}-[A-Z]{2}\/)?_?(?:[?#].*)?$/.test(
          next,
        )
          ? next
          : '/'
        return { redirect: { destination, permanent: false } }
      }
      owner = owner || !!(await server.ownerSub())
      if (server.pasteSignin && env.ILLUS_PUBLIC_URL?.startsWith('https://'))
        desktopOrigin = new URL(env.ILLUS_PUBLIC_URL).origin
    } catch {
      /* Show configuration help below. */
    }
  }
  const sourceUrl =
    env.ILLUS_SOURCE_URL || 'https://github.com/sangleshubham/flow-ai'
  return {
    props: {
      open: (env.ILLUS_ACCESS ?? 'open') === 'open',
      sourceUrl: /^https?:\/\//.test(sourceUrl)
        ? sourceUrl
        : 'https://github.com/sangleshubham/flow-ai',
      chatgpt: secret && !!env.ILLUS_TOKEN_ENC_KEY,
      password:
        secret &&
        owner &&
        (env.ILLUS_LOGIN_PASSWORD?.length ?? 0) >= MIN_PASSWORD_LENGTH,
      desktopOrigin,
      next,
      error: typeof query.error === 'string' ? query.error : null,
    },
  }
}
