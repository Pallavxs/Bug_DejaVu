import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { AuthLayout } from './AuthLayout.jsx';
import { clearAuthMessages, completePasswordReset } from './authSlice.js';
import { ROUTES } from '../../constants/routes.js';
import { validateEmail, validatePassword } from '../../constants/auth.js';
import { StateBanner } from '../../components/StateBanner.jsx';

export function ResetPasswordPage() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { resetEmail, status, error, notice, configured } = useSelector((state) => state.auth);

  const [email, setEmail] = useState(resetEmail || '');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    if (resetEmail && !email) setEmail(resetEmail);
  }, [resetEmail, email]);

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
    const passErr = validatePassword(newPassword);
    if (passErr) {
      setFormError(passErr);
      return;
    }
    if (newPassword !== confirmPassword) {
      setFormError('Passwords do not match.');
      return;
    }
    setFormError('');

    const action = await dispatch(
      completePasswordReset({
        email: email.trim(),
        code: code.trim(),
        newPassword
      })
    );
    if (completePasswordReset.fulfilled.match(action)) {
      navigate(ROUTES.LOGIN);
    }
  }

  const displayedError = formError || error?.message || '';
  const isSubmitting = status === 'loading';

  return (
    <AuthLayout
      title="Set a new password"
      subtitle="Enter the code from your email and choose a new password"
    >
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        {notice && <StateBanner type="info" title="Password reset" message={notice} />}
        {displayedError && (
          <StateBanner type="error" title="Reset failed" message={displayedError} />
        )}

        <div>
          <label htmlFor="reset-email" className="block text-xs font-medium text-[var(--bdv-text-secondary)] mb-1">
            Email address
          </label>
          <input
            id="reset-email"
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
          <label htmlFor="reset-code" className="block text-xs font-medium text-[var(--bdv-text-secondary)] mb-1">
            Verification code
          </label>
          <input
            id="reset-code"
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

        <div>
          <label htmlFor="reset-password" className="block text-xs font-medium text-[var(--bdv-text-secondary)] mb-1">
            New password
          </label>
          <div className="relative">
            <input
              id="reset-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              required
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Min 12 chars, upper, lower, number, symbol"
              className="w-full rounded-lg border border-[var(--bdv-input-border)] bg-[var(--bdv-input-bg)] px-3 py-2 pr-14 text-xs text-[var(--bdv-text)] placeholder:text-[var(--bdv-placeholder)] focus:border-[var(--bdv-accent)] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-medium text-[var(--bdv-text-muted)] hover:text-[var(--bdv-text)] cursor-pointer"
            >
              {showPassword ? 'Hide' : 'Show'}
            </button>
          </div>
        </div>

        <div>
          <label htmlFor="reset-confirm" className="block text-xs font-medium text-[var(--bdv-text-secondary)] mb-1">
            Confirm new password
          </label>
          <input
            id="reset-confirm"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            required
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Re-enter your new password"
            className="w-full rounded-lg border border-[var(--bdv-input-border)] bg-[var(--bdv-input-bg)] px-3 py-2 text-xs text-[var(--bdv-text)] placeholder:text-[var(--bdv-placeholder)] focus:border-[var(--bdv-accent)] focus:outline-none"
          />
        </div>

        <button
          type="submit"
          disabled={isSubmitting || !configured}
          className="w-full rounded-lg bg-[var(--bdv-accent)] px-4 py-2 text-xs font-medium text-[var(--bdv-accent-contrast)] hover:bg-[var(--bdv-accent-hover)] disabled:opacity-50 cursor-pointer transition-colors"
        >
          {isSubmitting ? 'Updating password...' : 'Reset password'}
        </button>

        <p className="text-center text-xs text-[var(--bdv-text-muted)]">
          <Link
            to={ROUTES.LOGIN}
            className="font-medium text-[var(--bdv-accent-text)] hover:text-[var(--bdv-accent-text-hover)]"
          >
            Back to sign in
          </Link>
        </p>
      </form>
    </AuthLayout>
  );
}
