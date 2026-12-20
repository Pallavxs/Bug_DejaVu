import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { AuthLayout } from './AuthLayout.jsx';
import { clearAuthMessages, requestPasswordReset } from './authSlice.js';
import { ROUTES } from '../../constants/routes.js';
import { validateEmail } from '../../constants/auth.js';
import { StateBanner } from '../../components/StateBanner.jsx';

export function ForgotPasswordPage() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { status, error, configured } = useSelector((state) => state.auth);

  const [email, setEmail] = useState('');
  const [formError, setFormError] = useState('');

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
    setFormError('');

    const action = await dispatch(requestPasswordReset({ email: email.trim() }));
    if (requestPasswordReset.fulfilled.match(action)) {
      navigate(ROUTES.RESET_PASSWORD);
    }
  }

  const displayedError = formError || error?.message || '';
  const isSubmitting = status === 'loading';

  return (
    <AuthLayout
      title="Reset your password"
      subtitle="We will send a password reset code to your verified email"
    >
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        {displayedError && (
          <StateBanner type="error" title="Request failed" message={displayedError} />
        )}

        <div>
          <label htmlFor="forgot-email" className="block text-xs font-medium text-[var(--bdv-text-secondary)] mb-1">
            Email address
          </label>
          <input
            id="forgot-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
            className="w-full rounded-lg border border-[var(--bdv-input-border)] bg-[var(--bdv-input-bg)] px-3 py-2 text-xs text-[var(--bdv-text)] placeholder:text-[var(--bdv-placeholder)] focus:border-[var(--bdv-accent)] focus:outline-none"
          />
        </div>

        <button
          type="submit"
          disabled={isSubmitting || !configured}
          className="w-full rounded-lg bg-[var(--bdv-accent)] px-4 py-2 text-xs font-medium text-[var(--bdv-accent-contrast)] hover:bg-[var(--bdv-accent-hover)] disabled:opacity-50 cursor-pointer transition-colors"
        >
          {isSubmitting ? 'Sending code...' : 'Send reset code'}
        </button>

        <p className="text-center text-xs text-[var(--bdv-text-muted)]">
          Remembered your password?{' '}
          <Link
            to={ROUTES.LOGIN}
            className="font-medium text-[var(--bdv-accent-text)] hover:text-[var(--bdv-accent-text-hover)]"
          >
            Sign in
          </Link>
        </p>
      </form>
    </AuthLayout>
  );
}
