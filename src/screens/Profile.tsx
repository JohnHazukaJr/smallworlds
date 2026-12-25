import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { BillingPanel } from '../components/BillingPanel';
import { PassphraseDialog } from '../components/PassphraseDialog';
import { addedMessage, ExportWorldDialog, useOpenFile } from '../components/SavedFiles';
import { useAuth } from '../cloud/authStore';
import { isCloudConfigured } from '../cloud/supabase';
import { db } from '../db';
import { packFile } from '../files/savedFile';
import { useVault } from '../security/vault';
import { useSettings } from '../store/settings';
import {
  clearStoragePressure, estimateStorage, hasStoragePressure, requestPersistentStorage, type StorageReport
} from '../storage/quota';
import { deviceHasSecrets, exportDevice } from '../sync/serialize';
import { pullEncryptedSecrets, pushEncryptedSecrets, syncNow, useSyncMeta } from '../sync/engine';
import { formatUserError } from '../errors';
import { ErrorNote, Field, Mono, phoneChrome, useViewport } from '../ui/bits';
import { avatarStyle, plateStyle, VIS } from '../ui/theme';
import { LegalLinks } from './Legal';
import type { Visibility, World } from '../types';
import { downloadBlob } from '../ui/download';

export function Profile() {
  const { band } = useViewport();
  const phone = phoneChrome(band);
  const compact = band === 'compact';
  const s = useSettings();
  const vaultEnabled = useVault((v) => v.enabled);
  /** The keys go into a backup, so one with any needs a passphrase. */
  const hasKeys = vaultEnabled || s.providers.some((p) => !!p.apiKey?.trim());
  const [exporting, setExporting] = useState(false);
  const [exportingWorld, setExportingWorld] = useState<World | null>(null);
  const [backupDialog, setBackupDialog] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [storage, setStorage] = useState<StorageReport | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);

  const worlds = useLiveQuery(() => db.worlds.toArray(), []) ?? [];
  const stats = useLiveQuery(async () => {
    const [chapters, cast, turns] = await Promise.all([
      db.episodes.count(),
      db.characters.count(),
      db.turns.toArray()
    ]);
    const words = turns.reduce((n, t) => n + t.text.split(/\s+/).length, 0);
    return { chapters, cast, words };
  }, []);

  useEffect(() => {
    void estimateStorage().then(setStorage);
    void requestPersistentStorage().then(setPersisted);
  }, [worlds.length]);

  const exportDeviceBackup = async (passphrase: string) => {
    setExporting(true);
    setError('');
    try {
      const device = await exportDevice();
      const date = new Date().toISOString().slice(0, 10);
      if (deviceHasSecrets(device) && !passphrase) {
        throw new Error('This backup includes API keys — enter a passphrase to encrypt it.');
      }
      downloadBlob(await packFile(device, passphrase), `small-worlds-device-${date}${passphrase ? '.enc' : ''}.zip`);
      clearStoragePressure();
    } catch (e) {
      setError(formatUserError(e));
    } finally {
      setExporting(false);
    }
  };

  const restore = useOpenFile({
    onError: (message) => { setError(message); setNotice(''); },
    onDone: ({ worlds: ids, pictures }) => {
      clearStoragePressure();
      setNotice(pictures ? addedMessage(pictures) : `Restored ${ids.length} world${ids.length === 1 ? '' : 's'}. Unlock if the vault was restored.`);
    }
  });

  const storageWarn = storage?.warn || hasStoragePressure();

  return (
    <div className="fade-in" style={{
      paddingTop: phone ? 'calc(26px + env(safe-area-inset-top))' : 42,
      paddingRight: phone ? 18 : 46,
      paddingBottom: phone ? 24 : 70,
      paddingLeft: phone ? 18 : 46,
      maxWidth: 1020
    }}>
      <div style={{ display: 'flex', gap: 22, alignItems: 'flex-start', flexWrap: 'wrap', marginBottom: 34 }}>
        <div style={avatarStyle(60, 84, 'var(--rule)')} />
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 9 }}>
          <div className="serif" style={{ fontWeight: 300, fontSize: compact ? 'var(--text-2xl)' : phone ? 'var(--text-2xl)' : 'var(--text-display)', lineHeight: 1.1, color: 'var(--ink-heading)' }}>Profile</div>
          <div style={{ fontSize: 'var(--text-sm)', lineHeight: 1.65, color: 'var(--ink-muted)', maxWidth: '58ch' }}>
            Worlds live in this browser first. Back up the whole device (stories, pictures, settings and encrypted keys), or sign in
            to sync across machines. AI keys never leave your device unencrypted.
          </div>
        </div>
      </div>

      {error && <div style={{ marginBottom: 18 }}><ErrorNote error={error} onDismiss={() => setError('')} /></div>}
      {notice && (
        <div style={{ marginBottom: 18 }}>
          <ErrorNote error={notice} tone="warn" onDismiss={() => setNotice('')} />
        </div>
      )}

      {storageWarn && (
        <div className="craft-row" style={{
          padding: '14px 16px', marginBottom: 22, borderColor: 'var(--color-line-strong)',
          display: 'flex', flexDirection: 'column', gap: 8
        }}>
          <Mono style={{ fontSize: 'var(--text-xs)', color: 'var(--accent)' }}>storage pressure</Mono>
          <div style={{ fontSize: 'var(--text-sm)', lineHeight: 1.55, color: 'var(--paper)' }}>
            This browser is running low on space{storage ? ` (${storage.label})` : ''}. Export a device backup now —
            if storage fills up, worlds or keys can fail to save.
          </div>
          <button className="btn-primary" style={{ alignSelf: 'flex-start' }} onClick={() => setBackupDialog(true)}>
            Back up this device
          </button>
        </div>
      )}

      <AccountSection onError={setError} onNotice={setNotice} />

      <div style={{ display: 'flex', gap: 26, flexWrap: 'wrap', borderTop: '1px solid var(--rule)', borderBottom: '1px solid var(--rule)', padding: '16px 0', marginBottom: 34 }}>
        {[
          ['worlds', String(worlds.length)],
          ['chapters', String(stats?.chapters ?? '—')],
          ['words written', stats ? `${Math.round(stats.words / 100) / 10}k` : '—'],
          ['cast created', String(stats?.cast ?? '—')],
          ['storage', storage ? `${storage.label}${persisted === true ? ' · kept' : persisted === false ? ' · may be cleared by the browser' : ''}` : '—']
        ].map(([k, v]) => (
          <div key={k} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div className="serif" style={{ fontSize: 'var(--text-xl)', color: 'var(--ink-heading)' }}>{v}</div>
            <Mono style={{ fontSize: 'var(--text-xs)' }}>{k}</Mono>
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 13, marginBottom: 34 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ fontSize: 'var(--text-base)', fontWeight: 600, color: 'var(--ink-heading)' }}>Your worlds</div>
          <div style={{ fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }}>
            sharing is a future feature — every world is private today
          </div>
        </div>
        {worlds.map((w) => (
          <div key={w.id} className="craft-row" style={{ padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
            <div style={{ ...plateStyle(w.hue, 46), width: 46, borderRadius: 12, border: '1px solid var(--rule)', padding: 0 }} />
            <div style={{ flex: 1, minWidth: 180, display: 'flex', flexDirection: 'column', gap: 3 }}>
              <div className="serif" style={{ fontSize: 'var(--text-lg)', color: 'var(--ink-heading)' }}>{w.title}</div>
              <div style={{ fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }}>{w.line.slice(0, 60)}</div>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                className="btn-ghost" style={{ fontSize: 'var(--text-xs)', padding: '6px 12px' }}
                onClick={() => setExportingWorld(w)}
              >Export</button>
            </div>
          </div>
        ))}
        {worlds.length === 0 && <div style={{ fontSize: 'var(--text-sm)', opacity: 0.5 }}>No worlds yet.</div>}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 15 }}>
        <div className="craft-row" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 13 }}>
          <Mono style={{ fontSize: 'var(--text-xs)' }}>default for new worlds</Mono>
          {(Object.entries(VIS) as Array<[Visibility, typeof VIS[Visibility]]>).map(([id, v]) => {
            const active = s.defaultVisibility === id;
            return (
              <button key={id} onClick={() => s.setDefaultVisibility(id)} style={{
                textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 5,
                border: '1px solid var(--rule)',
                background: active ? 'var(--color-surface-2)' : 'transparent',
                color: active ? 'var(--ink-heading)' : 'var(--ink-muted)',
                borderRadius: 4, padding: '13px 15px', cursor: 'pointer',
                boxShadow: active ? 'inset 0 -2px 0 var(--color-accent)' : 'none'
              }}>
                <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600 }}>{v.label}</div>
                <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.5, opacity: 0.68 }}>{v.line}</div>
              </button>
            );
          })}
        </div>

        <div className="craft-row" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Mono style={{ fontSize: 'var(--text-xs)' }}>your data</Mono>
          {[
            ['All stories & cast', 'IndexedDB, this device'],
            ['API keys', vaultEnabled ? 'Encrypted with your passphrase' : 'Stored on this device. Add a passphrase in Settings to encrypt them.'],
            ['Used for model training', 'never by this app — your provider’s policy applies'],
            ['Cloud sync', isCloudConfigured() ? 'optional — sign in above' : 'configure VITE_SUPABASE_* to enable']
          ].map(([label, value]) => (
            <div key={label} style={{ display: 'flex', alignItems: 'center', gap: 12, justifyContent: 'space-between' }}>
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }}>{label}</div>
              <div style={{ fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)', color: 'var(--ink-heading)', textAlign: 'right' }}>{value}</div>
            </div>
          ))}
          <div style={{ borderTop: '1px solid var(--rule)', paddingTop: 14, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button className="btn-primary" disabled={exporting} onClick={() => setBackupDialog(true)}>
              {exporting ? 'Exporting…' : 'Back up this device'}
            </button>
            <button className="btn-ghost" disabled={restore.busy} onClick={restore.pick}>
              {restore.busy ? 'Restoring…' : 'Restore device'}
            </button>
          </div>
          <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.5, color: 'var(--ink-muted)' }}>
            A device backup has all your worlds with their pictures and clips, your settings, and your API keys. With keys in it, it needs a passphrase.
          </div>
          <LegalLinks />
        </div>
      </div>

      <PassphraseDialog
        open={backupDialog}
        title="Back up this device"
        description={`All your worlds with their pictures and clips, and your settings. ${hasKeys
          ? 'Your API keys are in it too, so it needs a passphrase.'
          : 'Add a passphrase to encrypt the file, or leave it blank for a file anyone can read.'}`}
        mode="set"
        allowEmpty={!hasKeys}
        emptyLabel="Leave blank for a readable file"
        submitLabel="Download backup"
        busy={exporting}
        onCancel={() => setBackupDialog(false)}
        onSubmit={(pass) => {
          void exportDeviceBackup(pass).finally(() => setBackupDialog(false));
        }}
      />

      <ExportWorldDialog world={exportingWorld} onClose={() => setExportingWorld(null)} onError={setError} />
      {restore.parts}
    </div>
  );
}

function AccountSection({
  onError, onNotice
}: {
  onError: (msg: string) => void;
  onNotice: (msg: string) => void;
}) {
  const auth = useAuth();
  const sync = useSyncMeta();
  const [tab, setTab] = useState<'phone' | 'email' | 'google'>('email');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [secretsPass, setSecretsPass] = useState('');
  const [totp, setTotp] = useState<{ qr: string; secret: string; factorId: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');

  if (!auth.configured) {
    return (
      <div className="craft-row" style={{ padding: 20, marginBottom: 28, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <Mono style={{ fontSize: 'var(--text-xs)' }}>account · cloud sync</Mono>
        <div style={{ fontSize: 'var(--text-sm)', lineHeight: 1.6, color: 'var(--ink-muted)' }}>
          Cloud sync is off. Copy <code style={{ fontFamily: 'IBM Plex Mono, monospace', fontSize: 'var(--text-xs)' }}>.env.example</code> to
          <code style={{ fontFamily: 'IBM Plex Mono, monospace', fontSize: 'var(--text-xs)' }}> .env.local</code>, add your Supabase URL and anon key,
          run every file in <code style={{ fontFamily: 'IBM Plex Mono, monospace', fontSize: 'var(--text-xs)' }}>supabase/migrations/</code> in order,
          then restart the dev server. Phone SMS needs Twilio (paid); email and Google are free-tier friendly; TOTP MFA is optional.
        </div>
      </div>
    );
  }

  const run = async (fn: () => Promise<void>, opts?: { skipError?: boolean }) => {
    setBusy(true);
    onError('');
    onNotice('');
    try {
      await fn();
    } catch (e) {
      // syncNow already sets useSyncMeta.error — avoid a duplicate banner.
      if (!opts?.skipError) onError(formatUserError(e));
    } finally {
      setBusy(false);
    }
  };

  if (!auth.user) {
    return (
      <div className="craft-row" style={{ padding: 20, marginBottom: 28, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <Mono style={{ fontSize: 'var(--text-xs)' }}>sign in · equal options</Mono>
        <div style={{ fontSize: 'var(--text-sm)', lineHeight: 1.55, color: 'var(--ink-muted)' }}>
          Phone, email, or Google — pick whichever you prefer. None is required to play locally.
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {(['email', 'phone', 'google'] as const).map((t) => (
            <button
              key={t}
              className={tab === t ? 'btn-primary' : 'btn-ghost'}
              style={{ fontSize: 'var(--text-xs)', padding: '6px 12px', textTransform: 'capitalize' }}
              onClick={() => setTab(t)}
            >{t}</button>
          ))}
        </div>

        {tab === 'email' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Field label="Email">
              <input type="email" autoComplete="email" placeholder="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label="Password">
              <input type="password" autoComplete="current-password" placeholder="password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="btn-primary" disabled={busy || !email || !password} onClick={() => void run(() => auth.signInWithEmail(email, password))}>
                Sign in
              </button>
              <button className="btn-ghost" disabled={busy || !email || !password} onClick={() => void run(() => auth.signUpWithEmail(email, password))}>
                Create account
              </button>
            </div>
          </div>
        )}

        {tab === 'phone' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Field label="Phone">
              <input type="tel" autoComplete="tel" placeholder="+1…" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </Field>
            {!otpSent ? (
              <button className="btn-primary" disabled={busy || !phone} onClick={() => void run(async () => {
                await auth.signInWithPhone(phone);
                setOtpSent(true);
              })}>Send code</button>
            ) : (
              <>
                <Field label="Code">
                  <input autoComplete="one-time-code" placeholder="SMS code" value={otp} onChange={(e) => setOtp(e.target.value)} />
                </Field>
                <button className="btn-primary" disabled={busy || !otp} onClick={() => void run(() => auth.verifyPhoneOtp(phone, otp))}>
                  Verify
                </button>
              </>
            )}
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }}>SMS is billed via Twilio on your Supabase project.</div>
          </div>
        )}

        {tab === 'google' && (
          <button className="btn-primary" disabled={busy} onClick={() => void run(() => auth.signInWithGoogle())}>
            Continue with Google
          </button>
        )}
      </div>
    );
  }

  if (auth.mfaRequired) {
    return (
      <div className="craft-row" style={{ padding: 20, marginBottom: 28, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <Mono style={{ fontSize: 'var(--text-xs)' }}>two-step sign-in</Mono>
        <div style={{ fontSize: 'var(--text-sm)', lineHeight: 1.6, color: 'var(--paper)' }}>
          This account uses an authenticator app. Enter its current code to finish signing in. Sync stays paused until you do.
        </div>
        <input autoComplete="one-time-code" inputMode="numeric" placeholder="6-digit code" value={totpCode} onChange={(e) => setTotpCode(e.target.value)} />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn-primary" disabled={busy || totpCode.trim().length < 6} onClick={() => void run(async () => {
            await auth.verifyMfa(totpCode.trim());
            setTotpCode('');
          })}>Verify</button>
          <button className="btn-quiet" disabled={busy} onClick={() => void run(() => auth.signOut())}>Sign out</button>
        </div>
      </div>
    );
  }

  const last = sync.lastSyncedAt
    ? new Date(sync.lastSyncedAt).toLocaleString()
    : 'never';

  return (
    <div className="craft-row" style={{ padding: 20, marginBottom: 28, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <Mono style={{ fontSize: 'var(--text-xs)' }}>signed in</Mono>
        <button className="btn-quiet" style={{ fontSize: 'var(--text-xs)' }} disabled={busy} onClick={() => void run(() => auth.signOut())}>Sign out</button>
      </div>
      <div style={{ fontSize: 'var(--text-sm)', color: 'var(--paper)' }}>
        {auth.user.email || auth.user.phone || auth.user.id.slice(0, 8)}
      </div>
      <div style={{ fontFamily: 'var(--font-ui)', fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }}>
        last synced · {last}
        {sync.lastResult ? ` · ${sync.lastResult}` : ''}
      </div>
      {sync.error && (
        <ErrorNote
          error={`Sync failed: ${sync.error}`}
          onDismiss={() => useSyncMeta.setState({ error: '' })}
        />
      )}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button
          className="btn-primary"
          disabled={busy || sync.busy}
          onClick={() => void run(async () => { await syncNow(); }, { skipError: true })}
        >
          {sync.busy ? 'Syncing…' : 'Sync now'}
        </button>
      </div>

      <BillingPanel userId={auth.user.id} onError={onError} />

      <div style={{ borderTop: '1px solid var(--rule)', paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <Mono style={{ fontSize: 'var(--text-xs)' }}>encrypted API keys (E2E)</Mono>
        <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.5, color: 'var(--ink-muted)' }}>
          Separate from your account password. Encrypts provider keys so the server only stores ciphertext.
        </div>
        <input
          type="password"
          placeholder="secrets passphrase"
          value={secretsPass}
          onChange={(e) => setSecretsPass(e.target.value)}
        />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn-ghost" disabled={busy || !secretsPass} onClick={() => void run(() => pushEncryptedSecrets(secretsPass))}>
            Upload keys
          </button>
          <button className="btn-ghost" disabled={busy || !secretsPass} onClick={() => void run(async () => {
            const n = await pullEncryptedSecrets(secretsPass);
            onNotice(`Restored ${n} key${n === 1 ? '' : 's'} into memory.`);
          })}>
            Download keys
          </button>
        </div>
      </div>

      <div style={{ borderTop: '1px solid var(--rule)', paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <Mono style={{ fontSize: 'var(--text-xs)' }}>optional TOTP MFA</Mono>
        {auth.factors.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }}>
              {auth.factors.length} authenticator factor{auth.factors.length > 1 ? 's' : ''} enrolled.
            </div>
            {auth.factors.map((f) => (
              <button key={f.id} className="btn-quiet" style={{ alignSelf: 'flex-start', fontSize: 'var(--text-xs)' }}
                onClick={() => void run(() => auth.unenrollFactor(f.id))}>
                Remove {f.friendly_name || 'factor'}
              </button>
            ))}
          </div>
        ) : !totp ? (
          <button className="btn-ghost" disabled={busy} onClick={() => void run(async () => {
            setTotp(await auth.enrollTotp());
          })}>Enroll authenticator</button>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }}>Scan with your authenticator, then enter a code.</div>
            <img src={totp.qr} alt="TOTP QR" style={{ width: 160, height: 160, borderRadius: 8, background: '#fff' }} />
            <Mono style={{ fontSize: 'var(--text-xs)' }}>{totp.secret}</Mono>
            <input placeholder="6-digit code" value={totpCode} onChange={(e) => setTotpCode(e.target.value)} />
            <button className="btn-primary" disabled={busy || totpCode.length < 6} onClick={() => void run(async () => {
              await auth.challengeTotp(totp.factorId, totpCode);
              setTotp(null);
              setTotpCode('');
            })}>Confirm MFA</button>
          </div>
        )}
      </div>
    </div>
  );
}
