import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { AuthLayout } from './AuthLayout.jsx';
import { clearAuthMessages, loginUser } from './authSlice.js';
import { ROUTES } from '../../constants/routes.js';
import { validateEmail } from '../../constants/auth.js';
import { StateBanner } from '../../components/StateBanner.jsx';

export function LoginPage() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const { status, error, notice, configured } = useSelector((state) => state.auth);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    return () => {
      dispatch(clearAuthMessages());
    };
  }, [dispatch]);

  const fromPath = location.state?.from?.pathname
    ? `${location.state.from.pathname}${location.state.from.search || ''}`
    : ROUTES.OVERVIEW;

  async function handleSubmit(e) {
    e.preventDefault();
    const emailErr = validateEmail(email);
    if (emailErr) {
      setFormError(emailErr);
      return;
    }
    if (!password) {
      setFormError('Password is required.');
      return;
    }
    setFormError('');

    const action = await dispatch(loginUser({ email: email.trim(), password }));
    if (loginUser.fulfilled.match(action)) {
      navigate(fromPath, { replace: true });
    } else if (action.payload?.code === 'UserNotConfirmedException') {
      navigate(ROUTES.VERIFY_EMAIL);
    }
  }

  const displayedError = formError || error?.message || '';
  const isSubmitting = status === 'loading';

  return (
    <AuthLayout
      title="Sign in to Bug_DejaVu"
      subtitle="Access your monitored services, incidents, and AI investigations"
    >
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        {notice && <StateBanner type="info" title="Notice" message={notice} />}
        {displayedError && (
          <StateBanner type="error" title="Sign in failed" message={displayedError} />
        )}

        <div>
          <label htmlFor="login-email" className="block text-xs font-medium text-[var(--bdv-text-secondary)] mb-1">
            Email address
          </label>
          <input
            id="login-email"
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
          <div className="flex items-center justify-between mb-1">
            <label htmlFor="login-password" className="block text-xs font-medium text-[var(--bdv-text-secondary)]">
              Password
            </label>
            <Link
              to={ROUTES.FORGOT_PASSWORD}
              className="text-[11px] font-medium text-[var(--bdv-accent-text)] hover:text-[var(--bdv-accent-text-hover)]"
            >
              Forgot password?
            </Link>
          </div>
          <div className="relative">
            <input
              id="login-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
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

        <button
          type="submit"
          disabled={isSubmitting || !configured}
          className="w-full rounded-lg bg-[var(--bdv-accent)] px-4 py-2 text-xs font-medium text-[var(--bdv-accent-contrast)] hover:bg-[var(--bdv-accent-hover)] disabled:opacity-50 cursor-pointer transition-colors"
        >
          {isSubmitting ? 'Signing in...' : 'Sign in'}
        </button>

        <p className="text-center text-xs text-[var(--bdv-text-muted)]">
          Don&apos;t have an account?{' '}
          <Link
            to={ROUTES.REGISTER}
            className="font-medium text-[var(--bdv-accent-text)] hover:text-[var(--bdv-accent-text-hover)]"
          >
            Create account
          </Link>
        </p>
      </form>
    </AuthLayout>
  );
}
