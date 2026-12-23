import { ClerkProvider } from '@clerk/nextjs'
import { currentUser } from '@clerk/nextjs/server'
import { Analytics } from '@vercel/analytics/next'
import type { Metadata } from 'next'
import { OriThemeProvider } from '../components/theme-provider'
import { normalizeOriPreferences } from '../lib/theme-settings'
import './globals.css'

export const metadata: Metadata = {
  title: {
    default: 'Ori — Think clearly. Build boldly.',
    template: '%s | Ori',
  },
  description: 'Ori brings conversation, coding, and creative work into one focused place.',
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const user = await currentUser()
  const initialPreferences = normalizeOriPreferences(user?.privateMetadata?.oriPreferences)

  return (
    <html
      lang="en"
      data-ori-appearance={initialPreferences.appearance}
      data-ori-accent={initialPreferences.accent}
    >
      <body>
        <ClerkProvider afterSignOutUrl="/">
          <OriThemeProvider initialPreferences={initialPreferences}>
            {children}
            <Analytics />
          </OriThemeProvider>
        </ClerkProvider>
      </body>
    </html>
  )
}
