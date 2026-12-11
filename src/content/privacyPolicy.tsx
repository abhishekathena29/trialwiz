import type { ReactNode } from 'react';

import { PRIVACY_CONTACT_EMAIL, PRIVACY_POLICY_VERSION, type PolicyAudience } from './privacyConsent';

function Contact() {
  return PRIVACY_CONTACT_EMAIL ? (
    <a href={`mailto:${PRIVACY_CONTACT_EMAIL}`}>{PRIVACY_CONTACT_EMAIL}</a>
  ) : (
    <>TrialWiz admin</>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="pp-section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

/** Short policy for patients, family members and caregivers. */
export function IndividualPolicy() {
  return (
    <div className="pp">
      <p>
        TrialWiz helps you find cancer clinical trials in India. You can search without an account — an account only lets
        you save trials to look at later. We keep what we collect to the minimum.
      </p>
      <Section title="What we collect">
        <ul>
          <li>
            <b>Your email address and password</b> — to sign you in. Passwords are handled by Google Firebase
            Authentication; nobody at TrialWiz can see them.
          </li>
          <li>
            <b>Your name and phone number</b>, only if you give them. Your phone is visible only to you and TrialWiz
            admin.
          </li>
          <li>
            <b>The trials you save.</b> Only you can see this list — not other users, and not TrialWiz admin.
          </li>
          <li>When your account was created and when you last signed in.</li>
        </ul>
      </Section>
      <Section title="What we don't collect">
        <p>
          We don't ask for your diagnosis, medical records or ID documents. If you use your location to find nearby
          trials, it is used on your device to work out distances; only a rough area (for example a city) is counted,
          without your name, in our anonymous search statistics.
        </p>
      </Section>
      <Section title="How we use it">
        <p>
          Only to run your account. We don't sell your data, show ads, or share it with trial sponsors or hospitals.
          Your data is stored with Google Firebase and the site is hosted on Vercel.
        </p>
      </Section>
      <Section title="Your choices">
        <p>
          You can change your details or password at any time. To delete your account and everything in it, write to{' '}
          <Contact />.
        </p>
      </Section>
      <p className="pp-foot">
        TrialWiz is an information directory, not medical advice. Only the trial's own doctors can decide whether you are
        eligible. Policy version {PRIVACY_POLICY_VERSION}.
      </p>
    </div>
  );
}

/** Detailed policy for doctors, Principal Investigators, Trial Team Doctors and trial coordinators. */
export function ProviderPolicy({ audience }: { audience: Exclude<PolicyAudience, 'individual'> }) {
  const piLike = audience === 'pi' || audience === 'trialDoctor';
  const team = audience === 'coordinator';
  const referring = audience === 'doctor';
  const label = { doctor: 'referring doctor', pi: 'Principal Investigator', trialDoctor: 'Trial Team Doctor', coordinator: 'trial coordinator' }[audience];

  return (
    <div className="pp">
      <p>
        This policy explains what TrialWiz collects about you as a {label}, who can see it, why, and what you can do about
        it. TrialWiz lists cancer clinical trials recruiting in India so that patients and doctors can find them and
        reach the trial team. We process your data under India's Digital Personal Data Protection Act, 2023, on the basis
        of the consent you give here.
      </p>

      <Section title="1. What we collect">
        <ul>
          <li>
            <b>Account details:</b> your name, email address and account type. Your password is handled by Google Firebase
            Authentication — nobody at TrialWiz can see it.
          </li>
          {!team && (
            <li>
              <b>Professional details:</b> your specialization{piLike ? ', hospital or institution, and city/state' : ''}.
            </li>
          )}
          {team && (
            <li>
              <b>Professional details:</b> your hospital and city/state (taken from your Principal Investigator), and the
              Principal Investigator(s) you work under.
            </li>
          )}
          <li>
            <b>Phone numbers:</b>{' '}
            {piLike || referring
              ? 'a public phone (for a PI or Trial Team Doctor, the default contact number on the trials you claim) and a private phone.'
              : 'one private phone number.'}
          </li>
          {(piLike || team) && (
            <li>
              <b>Verification and team records:</b> who verified or approved your account and when, the PIs you named,
              and every approval, rejection or revocation{piLike ? ' — including the ones you make for coordinators and other PIs' : ''}.
            </li>
          )}
          {(piLike || team) && (
            <li>
              <b>Trial activity:</b> trials you claim (with the contact name, phone and email you publish for them), trials
              and locations you add, trials you close or reopen and the reason, and edits you make.
            </li>
          )}
          {referring && (
            <li>
              <b>Saved trials:</b> the trials you save for your patients. Only you can see this list — not other users and
              not TrialWiz admin.
            </li>
          )}
          <li>
            <b>Activity records:</b> when your account was created and when you last signed in
            {piLike || team ? ', and an audit trail of account and trial changes (who changed what, and when)' : ''}.
          </li>
          {piLike && (
            <li>
              <b>Public registry data:</b> if your account was set up for you, it was created from your entry as an
              investigator on a public trial registry (CTRI or ClinicalTrials.gov).
            </li>
          )}
          <li>
            <b>Admin notes:</b> TrialWiz admin may record whether they have contacted you, with a short internal note.
          </li>
          <li>
            <b>Anonymous statistics:</b> searches are counted (cancer type, rough area, filters, number of results) without
            your name, email or device.
          </li>
        </ul>
        <p>We don't collect patient data, medical records or identity documents. Please don't enter patient details anywhere on TrialWiz.</p>
      </Section>

      <Section title="2. Who can see it">
        <ul>
          {piLike && (
            <li>
              <b>Anyone:</b> your PI profile — name, email, hospital, city/state and specialization — so trial coordinators
              can find you and ask to join your team. Also your public phone and the contact details you choose to publish
              on a trial you claim.
            </li>
          )}
          {team && (
            <li>
              <b>Anyone:</b> only the contact details you choose to publish on a trial you claim or add. Your profile itself
              is not public.
            </li>
          )}
          {referring && (
            <li>
              <b>Anyone:</b> nothing. Your profile isn't public.
            </li>
          )}
          {(piLike || team) && (
            <li>
              <b>Your team:</b> the Principal Investigators you named and the coordinators they approved see your profile,
              your team's claims and trials, and the team's approval history. Verified PIs at your hospital see the PI
              verification history for that hospital.
            </li>
          )}
          <li>
            <b>Contact details you mark “Personal”</b> on a claim are never shown publicly — only to you and TrialWiz admin.
            Your private phone is visible only to you and TrialWiz admin.
          </li>
          <li>
            <b>TrialWiz admin</b> can see all of the above to verify accounts, fix listings and support you, and can open a
            read-only view of your portal to help with problems.
          </li>
        </ul>
      </Section>

      <Section title="3. Why we use it">
        <ul>
          <li>To run your account, sign you in and keep it secure.</li>
          {(piLike || team) && <li>To verify that you belong to a trial team, and to let your team approve and work with you.</li>}
          {(piLike || team) && <li>To show patients and referring doctors who to contact about a trial at your site.</li>}
          <li>To send you service emails — for example, that your account has been approved.</li>
          <li>To keep a record of changes, so mistakes can be traced and corrected.</li>
        </ul>
        <p>We don't sell your data, use it for advertising, or give it to trial sponsors or CROs.</p>
      </Section>

      <Section title="4. Service providers">
        <p>
          Your data is stored with Google Firebase (authentication and database), the site is hosted on Vercel, and emails
          are sent through an email delivery service. These providers process data on our behalf and may store it outside
          India.
        </p>
      </Section>

      <Section title="5. How long we keep it">
        <p>
          We keep your data while your account is active. When an account is deleted, its profile, phone numbers and saved
          trials are removed
          {piLike || team ? ', and its claims and added trials are transferred to your team or removed' : ''}. A record that
          the email was deleted is kept to stop misuse
          {piLike || team ? ', and approval and audit records are kept because they record decisions made by other people' : ''}.
        </p>
      </Section>

      <Section title="6. Your rights">
        <p>
          You can see and correct your details at any time from your profile. You can also ask us for a summary of your data,
          ask us to correct or delete it, withdraw your consent (which closes your account), or raise a complaint. Write to{' '}
          <Contact />. If you aren't satisfied with our reply, you can complain to the Data Protection Board of India.
        </p>
      </Section>

      <Section title="7. Security">
        <p>
          Access is controlled by database security rules: each piece of data can only be read by the people listed in
          section 2. Data is encrypted in transit and at rest by our providers. Choose a strong password, and change it if
          you were given a starting password.
        </p>
      </Section>

      <p className="pp-foot">
        If this policy changes materially, we will ask you to agree again. Policy version {PRIVACY_POLICY_VERSION}.
      </p>
    </div>
  );
}

export function PrivacyPolicyFor({ audience }: { audience: PolicyAudience }) {
  return audience === 'individual' ? <IndividualPolicy /> : <ProviderPolicy audience={audience} />;
}
