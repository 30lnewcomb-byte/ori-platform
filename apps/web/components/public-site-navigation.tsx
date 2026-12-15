"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import styles from "./public-site.module.css"

const navigation = [
  { href: "/", label: "Home" },
  { href: "/products", label: "Products" },
  { href: "/developers", label: "Developers" },
  { href: "/research", label: "Research" },
  { href: "/company", label: "Company" },
  { href: "/resources", label: "Resources" },
]

export function PublicSiteNavigation() {
  const pathname = usePathname()
  const [open, setOpen] = useState(false)
  const menuButtonRef = useRef<HTMLButtonElement | null>(null)
  const navigationRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!open) return

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return
      setOpen(false)
      menuButtonRef.current?.focus()
    }

    function onPointerDown(event: PointerEvent) {
      const target = event.target
      if (!(target instanceof Node)) return
      if (menuButtonRef.current?.contains(target) || navigationRef.current?.contains(target)) return
      setOpen(false)
    }

    window.addEventListener("keydown", onKeyDown)
    document.addEventListener("pointerdown", onPointerDown)
    return () => {
      window.removeEventListener("keydown", onKeyDown)
      document.removeEventListener("pointerdown", onPointerDown)
    }
  }, [open])

  useEffect(() => setOpen(false), [pathname])

  return (
    <>
      <button
        ref={menuButtonRef}
        className={styles.menuToggle}
        type="button"
        aria-label={open ? "Close navigation" : "Open navigation"}
        aria-expanded={open}
        aria-controls="ori-public-navigation"
        onClick={() => setOpen((value) => !value)}
      >
        <span />
        <span />
      </button>
      <nav
        ref={navigationRef}
        id="ori-public-navigation"
        className={open ? `${styles.navigation} ${styles.navigationOpen}` : styles.navigation}
        aria-label="Main navigation"
      >
        {navigation.map((item) => {
          const active = pathname === item.href || (item.href !== "/" && pathname.startsWith(item.href + "/"))
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              onClick={() => setOpen(false)}
            >
              {item.label}
            </Link>
          )
        })}
      </nav>
    </>
  )
}
