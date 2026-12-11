/** Bump when the wording changes materially — stored with each sign-up's consent. */
export const PRIVACY_POLICY_VERSION = '2026-12-08';

/** Where people write about their data: the PRIVACY_CONTACT_EMAIL env var (.env.local / Vercel),
 * baked in at build time — see vite.config.ts. */
export const PRIVACY_CONTACT_EMAIL: string = __PRIVACY_CONTACT_EMAIL__;

/** Who is reading — the account type picked on the sign-up form. */
export type PolicyAudience = 'individual' | 'doctor' | 'pi' | 'trialDoctor' | 'coordinator';

/** Individuals get the short policy; every professional account gets the detailed one. */
export const policyKind = (a: PolicyAudience): 'individual' | 'provider' => (a === 'individual' ? 'individual' : 'provider');

export interface PrivacyConsent {
  version: string;
  policy: 'individual' | 'provider';
  audience: PolicyAudience;
}

export function consentFor(audience: PolicyAudience): PrivacyConsent {
  return { version: PRIVACY_POLICY_VERSION, policy: policyKind(audience), audience };
}
