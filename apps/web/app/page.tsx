import { redirect } from 'next/navigation'
import { auth } from '@clerk/nextjs/server'
import Link from 'next/link'
import { SignInButton, SignUpButton } from '@clerk/nextjs'
import styles from './platform-landing.module.css'

export default async function HomePage() {
  const { userId } = await auth()
  if (userId) redirect('/chat')

  return (
    <main className={styles.page}>
      <a className={styles.skipLink} href="#main-content">Skip to content</a>
      <header className={styles.header}>
        <Link href="/" className={styles.brand} aria-label="Ori Platform home">
          <span className={styles.brandMark} aria-hidden="true"><span /></span>
          <span>ori <i>/</i> platform</span>
        </Link>
        <nav className={styles.navigation} aria-label="Main navigation">
          <a href="#workspace">Workspace</a>
          <a href="#capabilities">Capabilities</a>
          <Link href="/products">About the platform</Link>
        </nav>
        <div className={styles.headerActions}>
          <SignInButton mode="redirect" forceRedirectUrl="/chat">
            <button className={styles.signIn} type="button">Sign in</button>
          </SignInButton>
          <SignUpButton mode="redirect" forceRedirectUrl="/onboarding">
            <button className={styles.headerCta} type="button">Create account <span aria-hidden="true">↗</span></button>
          </SignUpButton>
        </div>
      </header>

      <div id="main-content">
        <section className={styles.hero} id="workspace">
          <div className={styles.heroCopy}>
            <p className={styles.eyebrow}><span /> YOUR WORKSPACE</p>
            <h1>Room to think.<br /><em>Space to work.</em></h1>
            <p className={styles.lede}>Ori is a focused workspace for conversations, ideas, and the work that grows from them. Start with a question, bring in your files, and keep the useful parts together.</p>
            <div className={styles.heroActions}>
              <SignUpButton mode="redirect" forceRedirectUrl="/onboarding">
                <button className={styles.primaryCta} type="button">Get started <span aria-hidden="true">↗</span></button>
              </SignUpButton>
              <SignInButton mode="redirect" forceRedirectUrl="/chat">
                <button className={styles.secondaryCta} type="button">Sign in to Ori</button>
              </SignInButton>
            </div>
            <p className={styles.note}>A practical workspace. Clear tools. Your work stays yours.</p>
          </div>

          <div className={styles.preview} aria-label="Preview of the Ori workspace">
            <div className={styles.previewTopbar}>
              <div className={styles.previewBrand}><span className={styles.previewMark} aria-hidden="true"><span /></span> ori</div>
              <span className={styles.previewContext}>WORKSPACE PREVIEW</span>
            </div>
            <div className={styles.previewBody}>
              <aside className={styles.previewSidebar}>
                <div className={styles.previewNew}><b>＋</b> New chat</div>
                <p>WORKSPACE</p>
                <div className={styles.previewNavActive}><span>◌</span> Chat</div>
                <p>RECENT</p>
                <div className={styles.previewRecent}>Project notes</div>
                <div className={styles.previewRecent}>Learning plan</div>
                <div className={styles.previewRecent}>A new idea</div>
                <div className={styles.previewAccount}><span /> Your account</div>
              </aside>
              <div className={styles.previewMain}>
                <div className={styles.previewWelcome}>
                  <span className={styles.previewEyebrow}>A PLACE TO BEGIN</span>
                  <strong>What are you<br />working on?</strong>
                  <p>Ask a question or bring an idea into focus.</p>
                </div>
                <div className={styles.previewComposer}>
                  <span>Message Ori...</span>
                  <span className={styles.previewSend}>↑</span>
                </div>
                <div className={styles.previewTools}><span>＋ Attach a file</span><span>Enter to send</span></div>
              </div>
            </div>
            <div className={styles.previewCaption}><span /> A simple space for the work in front of you.</div>
          </div>
        </section>

        <section className={styles.capabilities} id="capabilities">
          <div className={styles.sectionIntro}>
            <p className={styles.eyebrow}>BUILT AROUND THE WORK</p>
            <h2>Useful things, kept in one place.</h2>
            <p>No complicated product story. Just the core parts of a workspace designed to help you make progress.</p>
          </div>
          <div className={styles.capabilityGrid}>
            <article className={styles.capabilityCard}>
              <span className={styles.cardIndex}>01</span>
              <div><h3>Conversations</h3><p>Work through questions and ideas in a focused, text-first chat.</p></div>
            </article>
            <article className={styles.capabilityCard}>
              <span className={styles.cardIndex}>02</span>
              <div><h3>Your files</h3><p>Attach relevant files to a conversation and keep the context close to the work.</p></div>
            </article>
            <article className={styles.capabilityCard}>
              <span className={styles.cardIndex}>03</span>
              <div><h3>Chat history</h3><p>Return to previous conversations without losing your place.</p></div>
            </article>
          </div>
        </section>
      </div>

      <footer className={styles.footer}>
        <Link href="/" className={styles.footerBrand}>ori <i>/</i> platform</Link>
        <span>Made for thinking, learning, and getting things done.</span>
        <Link href="/products">Platform details ↗</Link>
      </footer>
    </main>
  )
}
