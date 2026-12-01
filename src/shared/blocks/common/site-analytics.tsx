import Script from 'next/script';

/**
 * Optional analytics tags, configured from the admin settings:
 * - `google_analytics_id`: Google Analytics 4 measurement ID (G-…)
 * - `cloudflare_analytics_token`: Cloudflare Web Analytics site token
 * Nothing is rendered when neither is set.
 */
export function SiteAnalytics({
  googleAnalyticsId,
  cloudflareToken,
}: {
  googleAnalyticsId?: string;
  cloudflareToken?: string;
}) {
  const gaId = googleAnalyticsId?.trim();
  const cfToken = cloudflareToken?.trim();
  if (!gaId && !cfToken) return null;
  return (
    <>
      {gaId ? (
        <>
          <Script
            src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(gaId)}`}
            strategy="afterInteractive"
          />
          <Script id="ga-init" strategy="afterInteractive">
            {`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config',${JSON.stringify(gaId)});`}
          </Script>
        </>
      ) : null}
      {cfToken ? (
        <Script
          src="https://static.cloudflareinsights.com/beacon.min.js"
          strategy="afterInteractive"
          data-cf-beacon={JSON.stringify({ token: cfToken })}
        />
      ) : null}
    </>
  );
}
