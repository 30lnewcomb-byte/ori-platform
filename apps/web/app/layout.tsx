import { ClerkProvider } from '@clerk/nextjs'
import { currentUser } from '@clerk/nextjs/server'
import { Analytics } from '@vercel/analytics/next'
import type { Metadata } from 'next'
import { OriThemeProvider } from '../components/theme-provider'
import { normalizeOriPreferences } from '../lib/theme-settings'
import './globals.css'

export const metadata: Metadata = {
  title: {
    default: 'Ori Platform — Your workspace',
    template: '%s | Ori',
  },
  description: 'A focused workspace for conversations, ideas, and the work that grows from them.',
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
