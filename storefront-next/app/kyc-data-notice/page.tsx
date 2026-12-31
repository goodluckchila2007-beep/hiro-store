import Link from 'next/link';

export default function KycDataNoticePage() {
  return (
    <main className="legal-page">
      <div className="legal-shell">
        <Link href="/account?tab=Profile" className="text-link">← Back to account profile</Link>
        <p className="section-kicker">HIRO STORE / CUSTOMER DATA</p>
        <h1>Identity verification & data notice</h1>
        <p className="legal-updated">Pre-launch notice · 31 December 2026</p>
        <div className="identity-status-note">
          <b>Important: Monnify identity verification is not active yet.</b>
          <span>HIRO STORE currently uses Monnify sandbox mode. Do not submit a BVN or NIN through the website until the dedicated-account verification flow is explicitly enabled in production.</span>
        </div>
        <h2>Why we will ask for BVN or NIN</h2>
        <p>Monnify requires a verified identity for a customer reserved deposit account. When the production flow is enabled, you will be able to choose one identifier: BVN or NIN. You will not need to provide both for the initial identity check. Higher account limits may have additional provider requirements.</p>
        <h2>Who receives your identity number</h2>
        <p>If you choose to continue and actively consent, the BVN or NIN will be submitted to Monnify for its identity verification and reserved-account process. HIRO STORE will not send identity numbers to the Nexus supplier or display them to sellers. Read the <a href="https://www.monnify.com/privacy" target="_blank" rel="noreferrer">Monnify privacy policy</a> for Monnify's own processing and retention terms.</p>
        <h2>What HIRO STORE plans to retain</h2>
        <ul>
          <li>A keyed, non-reversible identity fingerprint used only to prevent the same BVN/NIN being linked to multiple HIRO STORE accounts.</li>
          <li>The verified legal name, identity type, verification status and provider reference needed to secure the wallet and check seller payout names.</li>
          <li>The consent receipt: user account, notice version, consent scope, timestamp, IP hash and browser user-agent string.</li>
          <li>Dedicated-account details and wallet transaction records needed to operate and reconcile deposits.</li>
        </ul>
        <p><strong>HIRO STORE will not store the raw BVN/NIN in its application database.</strong> The identity fingerprint is still protected personal data and will be access-controlled.</p>
        <h2>Retention and your rights</h2>
        <p>HIRO STORE will retain records only for the period needed to provide the wallet service, resolve disputes and meet applicable financial, fraud-prevention and legal recordkeeping duties. The exact retention schedule and contact route for privacy requests must be published before production KYC is enabled; we will not activate the flow until that is finalized.</p>
        <p>You may request access to or correction of your account information and raise a privacy concern through <Link href="/support">HIRO STORE support</Link>. Deletion or withdrawal may be limited where records must be retained for legal or transaction-integrity reasons.</p>
        <h2>One identity, one customer account</h2>
        <p>A BVN or NIN already verified on another HIRO STORE customer account cannot be reused. If you believe another person has used your identity, stop and contact support; do not create another account to work around the restriction.</p>
        <h2>Payout name matching</h2>
        <p>For seller marketplace payouts, the verified legal name must match the independently verified bank account name. A mismatch blocks payout until the seller resolves the bank details. HIRO STORE will not silently pay a different account name.</p>
        <p className="legal-footnote">This is the implementation notice for the pre-launch flow. Production activation requires final privacy/legal review and a confirmed retention schedule.</p>
      </div>
    </main>
  );
}
