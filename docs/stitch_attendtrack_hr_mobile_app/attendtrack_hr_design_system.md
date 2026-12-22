---
name: "AttendTrack HR"
description: "A crisp, high-trust mobile-first workforce attendance and HR design system built on an 8-point grid, clean borders, and semantic status clarity."
---

## Overview

AttendTrack HR is a dedicated mobile-first workforce attendance and operations application for a single organization of 100–200 field and office employees. Inspired by Linear's spatial restraint, Stripe's crisp component craft, Ramp's typographic clarity, and Apple Human Interface Guidelines, the interface feels calm, trustworthy, and effortless to operate on 360px–412px Android devices—even outdoors in bright sunlight or on low-end hardware.

The aesthetic is **Corporate / Modern Minimalism**: crisp white cards (`#FFFFFF`) resting on a cool slate canvas (`#F8FAFC`), anchored by Deep Navy (`#101828`) typography and Primary Blue (`#2563EB`) actions. We avoid excessive gradients, decorative illustrations, heavy drop shadows, and visual clutter. Every screen prioritizes scannability, generous touch targets, and immediate clarity on attendance state, GPS readiness, and next actions.

## Colors

The palette is mode-agnostic (light-mode primary) to maximize outdoor legibility for field employees. Semantic status colors are strictly reserved for attendance states, permissions, and system feedback—never used decoratively.

- **Deep Navy (`#101828`):** Primary ink and high-authority surfaces (such as active camera/field headers).
- **Primary Blue (`#2563EB`) & Light Blue (`#EFF6FF`):** Primary actions, active navigation states, and selected controls.
- **Surfaces (`#F8FAFC` / `#FFFFFF`) & Border (`#E5E7EB`):** Cool off-white canvas with pure white elevated cards separated by 1px hairline borders.
- **Functional Status:** Success Green (`#16A34A`) for Present / Verified, Warning Amber (`#F59E0B`) for Half-Day / Pending / Weak GPS, Error Red (`#DC2626`) for Absent / Denied, and Neutral Gray (`#64748B`) for secondary metadata.

```yaml
colors:
  primary: "#2563EB"
  on-primary: "#FFFFFF"
  primary-container: "#EFF6FF"
  on-primary-container: "#1E3A8A"
  deep-navy: "#101828"
  on-deep-navy: "#FFFFFF"
  surface: "#F8FAFC"
  on-surface: "#101828"
  surface-container: "#FFFFFF"
  on-surface-container: "#101828"
  surface-container-low: "#F1F5F9"
  on-surface-variant: "#475569"
  neutral-gray: "#64748B"
  outline: "#E5E7EB"
  outline-variant: "#CBD5E1"
  success: "#16A34A"
  on-success: "#272727"
  success-container: "#DCFCE7"
  on-success-container: "#14532D"
  warning: "#F59E0B"
  on-warning: "#101828"
  warning-container: "#FEF3C7"
  on-warning-container: "#78350F"
  error: "#DC2626"
  on-error: "#FFFFFF"
  error-container: "#FEE2E2"
  on-error-container: "#7F1D1D"
```

## Typography

All interface text uses **Inter** for its tall x-height, crisp numerals, and high legibility on compact Android viewports. **JetBrains Mono** is reserved for employee codes (`EMP-1042`), GPS accuracy readings, and tabular timestamps where fixed-width alignment aids scanning. Numeric metrics, durations, and dates always carry `tabular-nums`.

```yaml
typography:
  display-lg:
    fontFamily: "Inter"
    fontSize: 36px
    fontWeight: 700
    lineHeight: 42px
    letterSpacing: -0.75px
  display-lg-mobile:
    fontFamily: "Inter"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 34px
    letterSpacing: -0.5px
  headline-lg:
    fontFamily: "Inter"
    fontSize: 24px
    fontWeight: 700
    lineHeight: 30px
    letterSpacing: -0.4px
  headline-md:
    fontFamily: "Inter"
    fontSize: 20px
    fontWeight: 600
    lineHeight: 26px
    letterSpacing: -0.25px
  title-md:
    fontFamily: "Inter"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: -0.1px
  body-md:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Inter"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0px
  label-md:
    fontFamily: "Inter"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.1px
  label-sm:
    fontFamily: "Inter"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 14px
    letterSpacing: 0.2px
  mono-sm:
    fontFamily: "JetBrains Mono"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0px
```

## Layout & Spacing

The layout follows a **Mobile-First Fluid Grid** designed for 360px, 390px, and 412px Android screens, with a strict **8-point spacing system** (plus a 4px half-step for tight icon-to-label alignment). Horizontal page margins are `16px`, section gaps are `16px`–`24px`, and all interactive touch targets meet a minimum `44px`–`48px` height. Bottom navigation bars reserve `72px` of safe bottom clearance on root destinations.

```yaml
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  2xl: 48px
  page-x: 16px
```

## Elevation & Depth

Hierarchy is established primarily through **Low-Contrast Hairline Borders** (`1px solid #E5E7EB`) and surface contrast (`#FFFFFF` cards over `#F8FAFC` canvas). Primary focal cards (such as the daily Attendance Status Card) may pair a `1px` border with a subtle ambient shadow (`0 1px 3px rgba(16, 24, 40, 0.06)`). Heavy drop shadows, glassmorphism blurs, and neon glows are strictly prohibited.

## Shapes

Cards use a consistent `16px`–`20px` corner radius (`rounded-md` and `rounded-lg`) to feel modern and approachable, while interactive controls (buttons and inputs) use `12px` (`rounded`) and status pills use `9999px` (`rounded-full`). Inner nested elements step down in radius (`inner ≈ outer - padding`).

```yaml
rounded:
  sm: 8px
  DEFAULT: 12px
  md: 16px
  lg: 20px
  xl: 24px
  full: 9999px
```

## Motion & Micro-interaction

Motion is crisp, fast, and purposeful—optimized for low-end Android devices. Interactive press states respond in `100ms`, while bottom sheets and status transitions decelerate smoothly over `200ms`–`250ms`. Nothing loops or bounces decoratively. Respect `prefers-reduced-motion` and animate only `transform` and `opacity`.

```yaml
motion:
  state-change:
    duration: 100ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 220ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

- **Tone of Voice:** Direct, calm, and operational—like a reliable colleague. Never use marketing buzzwords or exclamation-heavy cheerleading.
- **Capitalisation:** Sentence case for headings, labels, and status messages; Title Case only for proper nouns and role titles.
- **Action Labels:** Use clear verb phrases (`Check In`, `Confirm Check-In`, `Apply for Leave`, `Retake Selfie`), never generic `Submit` or `OK`.
- **Numbers & Dates:** Use `tabular-nums` for all times (`09:12 AM`), durations (`04h 18m`), GPS accuracy (`±8m`), and dates (`Sat, 19 Dec 2026`).

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Avatar** → `@components/avatar.html` — `avatar-image`, `avatar-editable`
- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Input Field** → `@components/input-field.html` — `input-field-text`, `input-field-icon`
