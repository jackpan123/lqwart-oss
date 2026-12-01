/**
 * Build-time stand-in for `@react-email/render`.
 *
 * The Resend SDK lazily imports the renderer for its `react` option. This app
 * sends pre-rendered HTML (src/shared/blocks/email/templates.ts), but bundlers
 * still follow the lazy import, and the renderer drags prettier (several MB)
 * into the Cloudflare Worker. next.config.mjs aliases the package here.
 */
function unavailable(): never {
  throw new Error('@react-email/render is excluded from this build; pass html instead of react to the email sender.');
}

export const render = unavailable;
export const renderAsync = unavailable;
export const pretty = unavailable;
export const toPlainText = unavailable;
