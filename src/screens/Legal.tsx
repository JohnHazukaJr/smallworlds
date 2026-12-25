import { COPYRIGHT_HOLDER, COPYRIGHT_YEAR, legalContactSentence } from '../legal';
import { useLegal } from '../ui/legalNav';
import { Mono, phoneChrome, useViewport } from '../ui/bits';

export function LegalLinks() {
  const open = useLegal((s) => s.open);
  return (
    <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
      <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)' }} onClick={() => open('privacy')}>Privacy</button>
      <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)' }} onClick={() => open('terms')}>Terms</button>
    </div>
  );
}

export function LegalOverlay() {
  const doc = useLegal((s) => s.doc);
  const close = useLegal((s) => s.close);
  const { band } = useViewport();
  const phone = phoneChrome(band);
  if (!doc) return null;

  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 80, overflow: 'auto',
      background: 'var(--ink)', color: 'var(--paper)'
    }}>
      <div style={{
        maxWidth: 720,
        paddingTop: phone ? 'calc(28px + env(safe-area-inset-top))' : 48,
        paddingRight: phone ? 20 : 40,
        paddingBottom: phone ? 'calc(28px + env(safe-area-inset-bottom))' : 64,
        paddingLeft: phone ? 20 : 40
      }}>
        <button className="btn-ghost" style={{ marginBottom: 22 }} onClick={close}>Back</button>
        <Mono style={{ letterSpacing: '0.01em', marginBottom: 10 }}>{doc === 'privacy' ? 'privacy' : 'terms'}</Mono>
        <h1 className="serif" style={{ fontWeight: 300, fontSize: phone ? 'var(--text-2xl)' : 'var(--text-display)', margin: '0 0 8px', color: 'var(--ink-heading)' }}>
          {doc === 'privacy' ? 'Privacy' : 'Terms'}
        </h1>
        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)', marginBottom: 22 }}>
          {COPYRIGHT_HOLDER} · {COPYRIGHT_YEAR}
          <div style={{ marginTop: 6 }}>{legalContactSentence()}</div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, fontSize: 'var(--text-base)', lineHeight: 1.65, color: 'var(--paper)', maxWidth: '68ch' }}>
          {(doc === 'privacy' ? PRIVACY : TERMS).map((block) => (
            <section key={block.title}>
              <h2 style={{ fontSize: 'var(--text-base)', fontWeight: 600, color: 'var(--ink-heading)', margin: '0 0 6px' }}>{block.title}</h2>
              {block.body.map((p) => <p key={p} style={{ margin: '0 0 8px' }}>{p}</p>)}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

const PRIVACY: Array<{ title: string; body: string[] }> = [
  {
    title: 'Who operates this',
    body: [
      `${COPYRIGHT_HOLDER} operates this app. ${legalContactSentence()}`,
      'Sign-in and synced worlds are stored by Supabase. Payments are processed by Stripe. We keep a credit ledger and a Stripe customer id, and we do not store your card number. Hosted model calls are sent to the provider configured for our relay. Those companies process data only to provide their own service.',
      'An account, synced stories, encrypted secrets, and the credit ledger stay until you delete the cloud account. Stripe may keep its own payment records under its policy. Erase all data removes only the copy on this device.'
    ]
  },
  {
    title: 'What stays on this device',
    body: [
      'Stories, cast, places, and continuity are stored in IndexedDB in this browser. Settings and API keys are stored in localStorage. Small Worlds does not run analytics, advertising, or third-party tracking.',
      'While the passphrase lock is on, stories, cast, places, and continuity are encrypted at rest in this browser (AES-256-GCM). A few index fields stay readable so the app can find a world; the prose is ciphertext. The passphrase is not recoverable. If the lock is off, story text is stored in plaintext. Use your operating system’s disk encryption if the device is shared.',
      'Fonts ship with the app. The app does not load type from Google or any other font host.'
    ]
  },
  {
    title: 'What leaves the device',
    body: [
      'When you write with your own API key, the prompt is sent only to the endpoint you configured (OpenRouter, Z.ai, Anthropic, OpenAI, a local server, or another URL you enter). That provider’s privacy policy applies to the prompt and the reply. Small Worlds does not sit in the middle of those calls, except the optional CORS relay.',
      'The CORS relay (for Z.ai and BigModel) is available only after you sign in. It forwards your request and your key to the allowlisted host and does not store the key or the story.',
      'If you turn on Small Worlds hosted models, prompts and image requests are sent to our relay. We use them to call a model provider with our key, meter credits, and stream the reply back. We do not use your stories to train models.'
    ]
  },
  {
    title: 'Accounts and cloud sync',
    body: [
      'Sign-in is optional. If you sign in, Supabase stores your account (email, phone, or Google identity, whichever you use) and the worlds you sync. Synced rows are tied to your user id and protected by row-level security.',
      'API keys uploaded from Profile are encrypted on this device before they are stored. The server holds ciphertext only. That upload can also carry the wrapped story key, still ciphertext. The secrets passphrase is not your account password and is not sent to the server.',
      'While the lock is on, synced story rows are the sealed form. Another device reads them only after you enter the same passphrase.',
      'Billing, if you subscribe or buy credits, is handled by Stripe. We store a Stripe customer id, subscription status, and a credit ledger. We do not store your card number.'
    ]
  },
  {
    title: 'Export, erase, and delete',
    body: [
      'Profile → Back up this device exports worlds with their pictures and clips, settings, and the encrypted key vault, including the wrapped story key. Worlds can also be exported on their own, whole or only their pictures and clips. With a passphrase the whole file is encrypted. While the lock is on, the story in a file without a passphrase stays sealed, and opens only under the same lock.',
      'Settings → Erase all data deletes stories, settings, and keys on this device only. It does not delete a cloud account.',
      'Settings or Profile → Delete cloud account deletes the signed-in user, synced stories, encrypted secrets, and billing rows, then erases this device. Export a backup first if you want to keep the stories.'
    ]
  }
];

const TERMS: Array<{ title: string; body: string[] }> = [
  {
    title: 'The service',
    body: [
      `${COPYRIGHT_HOLDER} is a writing app. You can use your own model providers at no charge from us, or buy hosted credits. Local stories and bring-your-own-key use do not require an account.`,
      'Hosted credits are a prepaid balance for model calls we make on your behalf. A monthly plan refills credits each paid period. A credit pack adds a one-time balance. Unused credits are not cash and are not transferred. Starter credits, when granted, are a one-time allowance for a new account.',
      'Prices and credit amounts are shown before you pay. Stripe processes the charge. You can cancel a subscription in the billing portal; access continues through the period you already paid. Cancelling does not refund the period you already paid for.',
      'A credit pack is spent as hosted calls succeed. If a hosted call fails before a reply is delivered, that charge is returned to your balance. Unused credits are not cash and are not refunded as money.',
      'You must be 18 or older. The app can write adult scenes when a world is marked adult. It is not for children, and we do not want an account for anyone under 18.'
    ]
  },
  {
    title: 'Your stories',
    body: [
      'Stories, characters, and worlds you create belong to you. The license on the software does not cover your content.',
      `You give ${COPYRIGHT_HOLDER} a limited license to store, sync, encrypt, and send a story to the model you selected, only to run the service. We do not claim your copyright and we do not train models on your stories.`,
      'Stories are encrypted at rest only while the app lock is on. The passphrase cannot be recovered if you lose it.',
      'You are responsible for the content you write, for what you keep or publish, and for complying with the terms of any model provider you connect. Do not use the app to harm people or to break the law.'
    ]
  },
  {
    title: 'Model output',
    body: [
      'Replies can be wrong, invented, incomplete, unavailable, or similar to someone else’s work. We do not warrant the prose. You decide what to keep and what to publish.',
      'We may refuse or stop hosted credits if a request breaks the law or the hosted model provider’s usage rules, or to protect the service.'
    ]
  },
  {
    title: 'Claims',
    body: [
      `You will cover claims against ${COPYRIGHT_HOLDER} that come from your stories, from content you ask a model to write, or from how you use a provider you connect.`,
      `To the extent the law allows, our total liability for a claim is the amount you paid us in the twelve months before the claim. If you paid nothing, we owe nothing in damages. We are not liable for lost stories, lost profits, or model output.`,
      legalContactSentence()
    ]
  },
  {
    title: 'The software',
    body: [
      `The app is proprietary. Copyright © ${COPYRIGHT_YEAR} ${COPYRIGHT_HOLDER}. You receive a license to use the hosted app. You do not receive a license to copy, modify, or redistribute the software.`,
      'The service is provided as is, without warranty. We can suspend hosted access for abuse, non-payment, or to protect the service.',
      'These terms and the privacy page are the agreement for using the hosted app. If a store later distributes a native build, that store’s terms apply to the download, and these terms still apply to the service.'
    ]
  }
];
