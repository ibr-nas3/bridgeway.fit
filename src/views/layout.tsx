import type { Child } from "hono/jsx";
import { raw } from "hono/html";
import { business } from "../config.ts";
import type { Account } from "../domain/accounts.ts";
import { VERSION } from "../version.ts";

export interface PageInfo { origin: string; path: string; indexing: boolean; canWrite: boolean; /** Off on the public preview. */ hasAccounts: boolean; account: Account | null; /** How someone can be given a link: emailed by Bridgeway, or shown to pass on by hand. */ links: { email: boolean; hand: boolean } }

const FOOTER = [["/for-pts", "Pricing for PTs"], ["/plans", "Client plans"], ["/your-plan", "Your chosen plan"], ["/about", "About"], ["/faq", "FAQ"], ["/contact", "Contact"],
  ["/terms", "Terms"], ["/privacy", "Privacy"], ["/cancellation-and-refunds", "Cancellation and refunds"]] as const;

const TEST_FOOTER = [["/privacy", "Privacy"], ["/terms", "Terms"], ["/contact", "Contact"]] as const;

interface LayoutProps {
  page: PageInfo; title: string; description: string; children?: Child;
  /** Workspace and client pages never belong in search results. */
  isPrivate?: boolean; structuredData?: object; /** The PT workspace and a client's own pages leave out the public menu. */ area?: "pt" | "home" | "client"; /** One centred column, for pages with one thing to do or read. */ narrow?: boolean; /** Said at the top of private pages when nothing is saved. */ preview?: Child;
}

const NAV = [["/for-clients", "For clients"], ["/for-pts", "For PTs"], ["/plans", "Client plans"], business.email.isPlaceholder ? ["/faq", "FAQ"] : ["/contact", "Contact"]] as const;
const PT_NAV = [["/pt", "Today"], ["/pt/rehab", "Rehab plans"], ["/pt/plans", "Client plans"]] as const;

export function Layout({ page, title, description, children, isPrivate, structuredData, area, narrow, preview = "Example data. Look around: saving is switched off." }: LayoutProps) {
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
          <meta property="og:image:alt" content="Two people crossing a stone bridge at sunrise. Bridgeway: nobody should have to recover alone" />
          <meta name="twitter:card" content="summary_large_image" />
          <meta name="theme-color" content="#d5e8ee" />
          <link rel="icon" href="/icon.svg" type="image/svg+xml" />
          {page.hasAccounts && <><link rel="manifest" href="/app.webmanifest" /><link rel="apple-touch-icon" href="/apple-touch-icon.png" /></>}
          <link rel="preload" href="/fonts/figtree.woff2" as="font" type="font/woff2" crossorigin="" />
          <link rel="stylesheet" href="/theme.css" />
          <link rel="stylesheet" href="/styles.css" />
          <link rel="stylesheet" href="/refine.css" />
          {structuredData && <script type="application/ld+json">{raw(JSON.stringify(structuredData).replaceAll("<", "\\u003c"))}</script>}
        </head>
        <body class={area}>
          <a class="skip" href="#main">Skip to main content</a>
          {page.hasAccounts && <p class="test-copy">Test copy. Invented clients only: don't add anyone real.</p>}
          <header class="site-header wrap">
            <a class="brand" href="/">
              <svg viewBox="0 0 44 24" width="38" height="21" aria-hidden="true"><path d="M1 5h42M5 5v17M22 5v17M39 5v17M5 20C8 9 19 9 22 20M22 20c3-11 14-11 17 0" /></svg>
              {business.name}
            </a>
            {area === "pt" && <nav class="pt-nav" aria-label="PT workspace">
              <ul role="list">{PT_NAV.map(([href, label]) => <li><a href={href} aria-current={current(href, href === "/pt")}>{label}</a></li>)}</ul>
            </nav>}
            {area !== "client" && area !== "pt" && !page.hasAccounts && <nav class="main-nav" aria-label="Main">
              <ul role="list">{NAV.map(([href, label]) => <li><a href={href} aria-current={current(href)}>{label}</a></li>)}</ul>
            </nav>}
            {page.hasAccounts ? page.account && <a class="button small secondary" href="/account" aria-current={current("/account")}>Account</a>
              : area === "client" ? !page.canWrite && <a class="button small secondary" href="/for-clients">Leave the example</a>
              : area === "pt" ? <a class="button small secondary" href="/">Leave workspace</a> : <a class="button small" href="/pt">Try the workspace</a>}
          </header>
          <main id="main" class={area === "home" ? undefined : narrow ? "wrap narrow" : "wrap"} tabindex={-1}>
            {isPrivate && (!page.canWrite || page.path.endsWith("/preview")) && <p class="preview">{preview}</p>}
            {children}
            {page.account && page.path !== "/feedback" && <p class="tell"><a href={`/feedback?from=${encodeURIComponent(page.path)}`} target="_blank" rel="noopener">Tell us what you think<span class="vh"> (opens in a new tab)</span></a></p>}
          </main>
          <footer class="site-footer">
            <div class="wrap">
              <div><p class="brand">{business.name}</p><p>Rehab plans, adjusted week by week.</p>{page.hasAccounts && <p>Version {VERSION}</p>}</div>
              <nav aria-label="Footer">
                <ul role="list">{(page.hasAccounts ? TEST_FOOTER : FOOTER).map(([href, label]) => <li><a href={href}>{label}</a></li>)}</ul>
              </nav>
            </div>
          </footer>
        </body>
      </html>
    </>
  );
}

export const Placeholder = ({ children }: { children?: Child }) => <span class="placeholder"><b>Placeholder</b> {children}</span>;
export const Saved = ({ message }: { message: string | undefined }) => (message ? <p class="notice good" id="saved" role="status">{message}</p> : null);
export const ExampleTag = () => <span class="tag">Example data</span>;
export const PhoneNumber = () => (
  <p>{business.phone.isPlaceholder ? <Placeholder>{business.phone.display}</Placeholder> : <a href={`tel:${business.phone.display.replaceAll(" ", "")}`}>{business.phone.display}</a>}</p>
);
export const EmailAddress = () => (
  <p>{business.email.isPlaceholder ? <Placeholder>Email address to be added</Placeholder> : <a href={`mailto:${business.email.address}`}>{business.email.address}</a>}</p>
);
export const Hours = () => (
  <dl class="hours">{business.hours.map((h) => <div><dt>{h.label}</dt><dd>{h.display}</dd></div>)}</dl>
);
