import type { Child } from "hono/jsx";
import { raw } from "hono/html";
import { business } from "../config.ts";

export interface PageInfo { origin: string; path: string; indexing: boolean; canWrite: boolean }

interface LayoutProps {
  page: PageInfo; title: string; description: string; children?: Child;
  /** Workspace and client pages never belong in search results. */
  isPrivate?: boolean; structuredData?: object; area?: "pt";
}

const NAV = [["/for-pts", "For PTs"], ["/plans", "Client plans"], ["/about", "About"], ["/faq", "FAQ"], ["/contact", "Contact"]] as const;
const PT_NAV = [["/pt", "Caseload"], ["/pt/plans", "Plan builder"], ["/pt/rehab", "Rehab plans"]] as const;

export function Layout({ page, title, description, children, isPrivate, structuredData, area }: LayoutProps) {
  const fullTitle = title === business.name ? title : `${title} | ${business.name}`;
  const url = page.origin + page.path;
  const current = (href: string, exact = false) => (page.path === href ? "page" : !exact && page.path.startsWith(`${href}/`) ? "true" : undefined);
  return (
    <>
      {raw("<!DOCTYPE html>")}
      <html lang={business.locale}>
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{fullTitle}</title>
          <meta name="description" content={description} />
          {(!page.indexing || isPrivate) && <meta name="robots" content="noindex" />}
          <link rel="canonical" href={url} />
          <meta property="og:type" content="website" />
          <meta property="og:site_name" content={business.name} />
          <meta property="og:locale" content="en_GB" />
          <meta property="og:title" content={fullTitle} />
          <meta property="og:description" content={description} />
          <meta property="og:url" content={url} />
          <meta property="og:image" content={`${page.origin}/og.png`} />
          <meta property="og:image:alt" content="Bridgeway: rehab plans, adjusted week by week" />
          <meta name="twitter:card" content="summary_large_image" />
          <meta name="theme-color" content="#1f4a3d" />
          <link rel="icon" href="/icon.svg" type="image/svg+xml" />
          <link rel="preload" href="/fonts/hyperlegible-next.woff2" as="font" type="font/woff2" crossorigin="" />
          <link rel="stylesheet" href="/theme.css" />
          <link rel="stylesheet" href="/styles.css" />
          {structuredData && <script type="application/ld+json">{raw(JSON.stringify(structuredData).replaceAll("<", "\\u003c"))}</script>}
        </head>
        <body>
          <a class="skip" href="#main">Skip to main content</a>
          <header class="site-header">
            <div class="wrap header-row">
              <a class="brand" href="/">
                <svg viewBox="0 0 44 24" width="44" height="24" aria-hidden="true"><path d="M1 5h42M5 5v17M22 5v17M39 5v17M5 20C8 9 19 9 22 20M22 20c3-11 14-11 17 0" /></svg>
                {business.name}
              </a>
              <a class="your-plan" href="/your-plan" aria-current={current("/your-plan")}>Your plan</a>
              <nav aria-label="Main">
                <ul>{NAV.map(([href, label]) => <li><a href={href} aria-current={current(href)}>{label}</a></li>)}</ul>
              </nav>
            </div>
          </header>
          {area === "pt" && (
            <nav class="pt-nav" aria-label="PT workspace">
              <ul class="wrap">{PT_NAV.map(([href, label]) => <li><a href={href} aria-current={current(href, href === "/pt")}>{label}</a></li>)}</ul>
            </nav>
          )}
          <main id="main" class="wrap" tabindex={-1}>
            {isPrivate && !page.canWrite && (
              <p class="notice">This is a read-only preview with example data. Forms are switched off until accounts are added.</p>
            )}
            {children}
          </main>
          <footer class="site-footer">
            <div class="wrap footer-grid">
              <div>
                <p><strong>{business.name}</strong></p>
                <p><a href={`mailto:${business.email}`}>{business.email}</a></p>
                <Phone />
              </div>
              <div>
                <p><strong>Contact hours</strong></p>
                <Hours />
              </div>
              <nav aria-label="Footer">
                <ul>
                  <li><a href="/pt">PT workspace</a></li>
                  <li><a href="/terms">Terms</a></li>
                  <li><a href="/privacy">Privacy</a></li>
                  <li><a href="/cancellation-and-refunds">Cancellation and refunds</a></li>
                </ul>
              </nav>
            </div>
          </footer>
        </body>
      </html>
    </>
  );
}

export const Placeholder = ({ children }: { children?: Child }) => <span class="placeholder"><b>Placeholder</b> {children}</span>;
export const ExampleTag = () => <span class="tag">Example data</span>;
export const Phone = () => (
  <p>{business.phone.isPlaceholder ? <Placeholder>{business.phone.display}</Placeholder> : <a href={`tel:${business.phone.display.replaceAll(" ", "")}`}>{business.phone.display}</a>}</p>
);
export const Hours = () => (
  <dl class="hours">{business.hours.map((h) => <div><dt>{h.label}</dt><dd>{h.display}</dd></div>)}</dl>
);
