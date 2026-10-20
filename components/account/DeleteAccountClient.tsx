"use client";
import { useState } from 'react';
import Link from 'next/link';
import { EmailAuthProvider, GoogleAuthProvider, OAuthProvider, reauthenticateWithCredential, reauthenticateWithPopup } from 'firebase/auth';
import { useAuth } from '@/hooks/useAuth';

export default function DeleteAccountClient() {
  const { user } = useAuth();
  const [confirmation, setConfirmation] = useState(''), [password, setPassword] = useState(''), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const apple = user?.providerData.some(provider => provider.providerId === 'apple.com');
  const passwordProvider = !apple && user?.providerData.some(provider => provider.providerId === 'password');
  async function submit() {
    if (!user || busy || confirmation !== 'DELETE') return;
    setBusy(true); setMessage('');
    try {
      let appleAccessToken: string | undefined;
      if (apple) {
        const result = await reauthenticateWithPopup(user, new OAuthProvider('apple.com'));
        appleAccessToken = OAuthProvider.credentialFromResult(result)?.accessToken;
        if (!appleAccessToken) throw Error('Apple verification could not complete. Please try again.');
      } else if (passwordProvider && user.email) await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
      else await reauthenticateWithPopup(user, new GoogleAuthProvider());
      const response = await fetch('/api/account/deletion', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken(true)}` }, body: JSON.stringify({ confirmation: 'DELETE', source: 'web', ...(appleAccessToken ? { appleAccessToken } : {}) }) });
      const result = await response.json();
      if (!response.ok) throw Error(result.message || 'Could not request deletion.');
      setPassword(''); setConfirmation('');
      setMessage(result.status === 'completed' ? 'Deletion is complete.' : `Your request is received. Our team will delete the account and associated content by ${new Date(result.dueAt).toLocaleDateString()} and confirm by email. You can cancel from the mobile account deletion screen before processing begins.`);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not request deletion. Please try again.'); }
    finally { setBusy(false); }
  }
  if (!user) return <div className="space-y-4"><p>Sign in in the new tab, then return here to verify the account you want to delete. The mobile app is not required.</p><Link className="btn-primary inline-block" href="/auth/login" target="_blank" rel="noopener noreferrer">Sign in to request deletion</Link><p className="text-sm text-muted">If you cannot access your account, contact <a className="text-gold" href="mailto:privacy@ileotaku.com?subject=IleOtaku%20account%20deletion">privacy@ileotaku.com</a>. We will verify ownership before acting.</p></div>;
  return <form onSubmit={event => { event.preventDefault(); void submit(); }} className="space-y-5"><p className="font-semibold">Account: {user.email || user.displayName}</p><label className="block">Type DELETE to confirm<input className="input-base mt-2 w-full" autoComplete="off" value={confirmation} onChange={event => setConfirmation(event.target.value)} disabled={busy} /></label>{passwordProvider && <label className="block">Confirm your password<input type="password" autoComplete="current-password" className="input-base mt-2 w-full" value={password} onChange={event => setPassword(event.target.value)} disabled={busy} /></label>}<button className="btn-primary disabled:opacity-50" disabled={busy || confirmation !== 'DELETE' || (passwordProvider && !password)}>{busy ? 'Verifying your request…' : 'Verify identity & request deletion'}</button>{message && <p role="status" className="rounded-xl border border-bg4 p-4">{message}</p>}</form>;
}
