import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { AuthLayout } from './AuthLayout.jsx';
import { clearAuthMessages, registerUser } from './authSlice.js';
import { ROUTES } from '../../constants/routes.js';
import { validateEmail, validatePassword } from '../../constants/auth.js';
import { StateBanner } from '../../components/StateBanner.jsx';

export function RegisterPage() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { status, error, configured } = useSelector((state) => state.auth);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    return () => {
      dispatch(clearAuthMessages());
    };
  }, [dispatch]);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!name.trim()) {
      setFormError('Full name is required.');
      return;
    }
    const emailErr = validateEmail(email);
    if (emailErr) {
      setFormError(emailErr);
      return;
    }
    const passErr = validatePassword(password);
    if (passErr) {
      setFormError(passErr);
      return;
    }
    if (password !== confirmPassword) {
      setFormError('Passwords do not match.');
      return;
    }
    setFormError('');

    const action = await dispatch(
      registerUser({ name: name.trim(), email: email.trim(), password })
    );
    if (registerUser.fulfilled.match(action)) {
      if (action.payload.userConfirmed) {
        navigate(ROUTES.LOGIN);
      } else {
        navigate(ROUTES.VERIFY_EMAIL);
      }
    }
  }

  const displayedError = formError || error?.message || '';
  const isSubmitting = status === 'loading';

  return (
    <AuthLayout
      title="Create your Bug_DejaVu account"
      subtitle="Register with Amazon Cognito to monitor your services"
    >
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        {displayedError && (
          <StateBanner type="error" title="Registration failed" message={displayedError} />
        )}

        <div>
          <label htmlFor="reg-name" className="block text-xs font-medium text-[var(--bdv-text-secondary)] mb-1">
            Full name
          </label>
          <input
            id="reg-name"
            type="text"
            autoComplete="name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ada Lovelace"
            className="w-full rounded-lg border border-[var(--bdv-input-border)] bg-[var(--bdv-input-bg)] px-3 py-2 text-xs text-[var(--bdv-text)] placeholder:text-[var(--bdv-placeholder)] focus:border-[var(--bdv-accent)] focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="reg-email" className="block text-xs font-medium text-[var(--bdv-text-secondary)] mb-1">
            Email address
          </label>
          <input
            id="reg-email"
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
          <label htmlFor="reg-password" className="block text-xs font-medium text-[var(--bdv-text-secondary)] mb-1">
            Password
          </label>
          <div className="relative">
            <input
              id="reg-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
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
          <p className="mt-1 text-[11px] text-[var(--bdv-text-muted)]">
            Must be at least 12 characters with uppercase, lowercase, number, and symbol.
          </p>
        </div>

        <div>
          <label htmlFor="reg-confirm" className="block text-xs font-medium text-[var(--bdv-text-secondary)] mb-1">
            Confirm password
          </label>
          <input
            id="reg-confirm"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            required
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Re-enter your password"
            className="w-full rounded-lg border border-[var(--bdv-input-border)] bg-[var(--bdv-input-bg)] px-3 py-2 text-xs text-[var(--bdv-text)] placeholder:text-[var(--bdv-placeholder)] focus:border-[var(--bdv-accent)] focus:outline-none"
          />
        </div>

        <button
          type="submit"
          disabled={isSubmitting || !configured}
          className="w-full rounded-lg bg-[var(--bdv-accent)] px-4 py-2 text-xs font-medium text-[var(--bdv-accent-contrast)] hover:bg-[var(--bdv-accent-hover)] disabled:opacity-50 cursor-pointer transition-colors"
        >
          {isSubmitting ? 'Creating account...' : 'Register'}
        </button>

        <p className="text-center text-xs text-[var(--bdv-text-muted)]">
          Already have an account?{' '}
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
