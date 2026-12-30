import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, KeyRound, Mail, Truck } from 'lucide-react';
import { mapAuthError, signInWithEmail, signUpWithEmail } from '../firebase/authService';

type AuthMode = 'signin' | 'signup';

export function AuthGate() {
  const [mode, setMode] = useState<AuthMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setErrorMessage('Enter both your email and password.');
      return;
    }

    if (mode === 'signup' && password.length < 6) {
      setErrorMessage('Password must be at least 6 characters long.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'signin') {
        await signInWithEmail(trimmedEmail, password);
      } else {
        await signUpWithEmail(trimmedEmail, password);
      }
    } catch (err) {
      setErrorMessage(mapAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setErrorMessage(null);
  };

  return (
    <main
      style={{
        paddingTop: 'calc(var(--safe-top) + 20px)',
        paddingBottom: 'calc(var(--safe-bottom) + 20px)',
        paddingLeft: 'calc(var(--safe-left) + 20px)',
        paddingRight: 'calc(var(--safe-right) + 20px)',
      }}
      className="pointer-events-none fixed inset-0 z-20 flex items-center justify-center md:justify-start"
    >
      <section
        aria-labelledby="auth-heading"
        className="pointer-events-auto w-full max-w-[400px] rounded-2xl border border-parchment/18 bg-harbor-900/86 p-6 text-parchment shadow-2xl backdrop-blur-xl md:ml-8"
      >
        {/* Game Brand Header */}
        <div className="mb-5 flex items-center gap-3.5">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-amber-tow text-harbor-950 shadow-md">
            <Truck className="h-6 w-6" aria-hidden="true" />
          </div>
          <div>
            <h1 id="auth-heading" className="font-display text-2xl font-extrabold tracking-tight text-parchment">
              Hookline
            </h1>
            <p className="text-xs font-medium text-parchment/70">
              Impound &amp; Dispatch — Driver Sign-In Required
            </p>
          </div>
        </div>

        {/* Mode Tabs */}
        <div
          role="tablist"
          aria-label="Account authentication mode"
          className="mb-5 grid grid-cols-2 gap-1.5 rounded-xl bg-harbor-950/70 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signin'}
            onClick={() => switchMode('signin')}
            className={`min-h-[42px] rounded-lg text-sm font-semibold transition-colors ${
              mode === 'signin'
                ? 'bg-harbor-700 text-parchment shadow-sm'
                : 'text-parchment/65 hover:text-parchment'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signup'}
            onClick={() => switchMode('signup')}
            className={`min-h-[42px] rounded-lg text-sm font-semibold transition-colors ${
              mode === 'signup'
                ? 'bg-harbor-700 text-parchment shadow-sm'
                : 'text-parchment/65 hover:text-parchment'
            }`}
          >
            Create Account
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="auth-email" className="mb-1.5 block text-sm font-medium text-parchment/90">
              Email address
            </label>
            <div className="relative">
              <Mail
                className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-parchment/50"
                aria-hidden="true"
              />
              <input
                id="auth-email"
                name="email"
                type="email"
                autoComplete="username"
                spellCheck={false}
                enterKeyHint="next"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="driver@hookline.city"
                className="min-h-[48px] w-full rounded-xl border border-parchment/18 bg-harbor-950/75 pr-4 pl-10 text-base text-parchment placeholder:text-parchment/35 focus:border-amber-tow focus:ring-2 focus:ring-amber-tow/40 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="auth-password" className="mb-1.5 block text-sm font-medium text-parchment/90">
              Password
            </label>
            <div className="relative">
              <KeyRound
                className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-parchment/50"
                aria-hidden="true"
              />
              <input
                id="auth-password"
                name={mode === 'signin' ? 'password' : 'new-password'}
                type={showPassword ? 'text' : 'password'}
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                enterKeyHint="done"
                minLength={6}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'signup' ? 'At least 6 characters' : 'Enter your password'}
                className="min-h-[48px] w-full rounded-xl border border-parchment/18 bg-harbor-950/75 pr-12 pl-10 text-base text-parchment placeholder:text-parchment/35 focus:border-amber-tow focus:ring-2 focus:ring-amber-tow/40 focus:outline-none"
              />
              <button
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute top-1/2 right-2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-parchment/60 hover:bg-parchment/10 hover:text-parchment focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-tow"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="rounded-xl border border-impound-coral/40 bg-impound-coral/15 px-3.5 py-2.5 text-sm text-parchment"
            >
              {errorMessage}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="flex min-h-[52px] w-full items-center justify-center rounded-xl bg-amber-tow px-5 font-display text-base font-bold text-harbor-950 shadow-lg transition-transform hover:bg-amber-glow active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-65"
          >
            {submitting
              ? mode === 'signin'
                ? 'Signing In…'
                : 'Creating Account…'
              : mode === 'signin'
                ? 'Sign In'
                : 'Create Account'}
          </button>
        </form>

        <p className="mt-4 text-xs leading-relaxed text-parchment/60">
          Your impound fleet, cash, reputation, and graphics settings sync automatically to your
          cloud profile.
        </p>
      </section>
    </main>
  );
}
