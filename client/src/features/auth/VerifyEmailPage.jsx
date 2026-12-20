import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { AuthLayout } from './AuthLayout.jsx';
import { clearAuthMessages, resendVerification, verifyEmailCode } from './authSlice.js';
import { ROUTES } from '../../constants/routes.js';
import { validateEmail } from '../../constants/auth.js';
import { StateBanner } from '../../components/StateBanner.jsx';

export function VerifyEmailPage() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { pendingVerificationEmail, status, error, notice, configured } = useSelector(
    (state) => state.auth
  );

  const [email, setEmail] = useState(pendingVerificationEmail || '');
  const [code, setCode] = useState('');
  const [formError, setFormError] = useState('');

  useEffect(() => {
    if (pendingVerificationEmail && !email) {
      setEmail(pendingVerificationEmail);
    }
  }, [pendingVerificationEmail, email]);

  useEffect(() => {
    return () => {
      dispatch(clearAuthMessages());
    };
  }, [dispatch]);

  async function handleSubmit(e) {
    e.preventDefault();
    const emailErr = validateEmail(email);
    if (emailErr) {
      setFormError(emailErr);
      return;
    }
    if (!code.trim()) {
      setFormError('Verification code is required.');
      return;
    }
    setFormError('');

    const action = await dispatch(verifyEmailCode({ email: email.trim(), code: code.trim() }));
    if (verifyEmailCode.fulfilled.match(action)) {
      navigate(ROUTES.LOGIN);
    }
  }

  async function handleResend() {
    const emailErr = validateEmail(email);
    if (emailErr) {
      setFormError(emailErr);
      return;
    }
    setFormError('');
    await dispatch(resendVerification({ email: email.trim() }));
  }

  const displayedError = formError || error?.message || '';
  const isSubmitting = status === 'loading';

  return (
    <AuthLayout
      title="Verify your email"
      subtitle="Enter the verification code sent to your email address"
    >
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        {notice && <StateBanner type="info" title="Verification" message={notice} />}
        {displayedError && (
          <StateBanner type="error" title="Verification failed" message={displayedError} />
        )}

        <div>
          <label htmlFor="verify-email" className="block text-xs font-medium text-[var(--bdv-text-secondary)] mb-1">
            Email address
          </label>
          <input
            id="verify-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
            className="w-full rounded-lg border border-[var(--bdv-input-border)] bg-[var(--bdv-input-bg)] px-3 py-2 text-xs text-[var(--bdv-text)] placeholder:text-[var(--bdv-placeholder)] focus:border-[var(--bdv-accent)] focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="verify-code" className="block text-xs font-medium text-[var(--bdv-text-secondary)] mb-1">
            Verification code
          </label>
          <input
            id="verify-code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="6-digit code"
            className="w-full rounded-lg border border-[var(--bdv-input-border)] bg-[var(--bdv-input-bg)] px-3 py-2 font-mono text-xs text-[var(--bdv-text)] placeholder:text-[var(--bdv-placeholder)] focus:border-[var(--bdv-accent)] focus:outline-none"
          />
        </div>

        <button
          type="submit"
          disabled={isSubmitting || !configured}
          className="w-full rounded-lg bg-[var(--bdv-accent)] px-4 py-2 text-xs font-medium text-[var(--bdv-accent-contrast)] hover:bg-[var(--bdv-accent-hover)] disabled:opacity-50 cursor-pointer transition-colors"
        >
          {isSubmitting ? 'Verifying...' : 'Verify email'}
        </button>

        <div className="flex items-center justify-between text-xs text-[var(--bdv-text-muted)]">
          <button
            type="button"
            disabled={isSubmitting || !configured}
            onClick={handleResend}
            className="font-medium text-[var(--bdv-accent-text)] hover:text-[var(--bdv-accent-text-hover)] disabled:opacity-50 cursor-pointer"
          >
            Resend code
          </button>
          <Link
            to={ROUTES.LOGIN}
            className="font-medium text-[var(--bdv-accent-text)] hover:text-[var(--bdv-accent-text-hover)]"
          >
            Back to sign in
          </Link>
        </div>
      </form>
    </AuthLayout>
  );
}
