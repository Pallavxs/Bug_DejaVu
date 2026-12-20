import { useSelector } from 'react-redux';
import { BrandLogo } from '../../components/BrandLogo.jsx';
import { StateBanner } from '../../components/StateBanner.jsx';
import { ThemeToggle } from '../../components/ThemeToggle.jsx';

export function AuthLayout({ title, subtitle, children }) {
  const { configured } = useSelector((state) => state.auth);

  return (
    <div className="min-h-screen bg-[var(--bdv-bg)] text-[var(--bdv-text)] flex flex-col justify-center px-4 py-10">
      <div className="fixed top-4 right-4">
        <ThemeToggle />
      </div>

      <div className="mx-auto w-full max-w-md space-y-5">
        <div className="flex flex-col items-center text-center space-y-2">
          <div className="flex items-center gap-3">
            <BrandLogo size={42} />
            <div className="text-left">
              <div className="text-base font-semibold tracking-tight text-[var(--bdv-text)]">
                Bug_DejaVu
              </div>
              <div className="text-[11px] font-medium text-[var(--bdv-text-muted)]">
                Observability
              </div>
            </div>
          </div>
          <h1 className="pt-2 text-lg font-semibold tracking-tight text-[var(--bdv-text)]">
            {title}
          </h1>
          {subtitle && (
            <p className="text-xs text-[var(--bdv-text-muted)]">{subtitle}</p>
          )}
        </div>

        {!configured && (
          <StateBanner
            type="warning"
            title="Amazon Cognito not configured"
            message="Set VITE_COGNITO_USER_POOL_ID and VITE_COGNITO_CLIENT_ID in your environment to enable Cognito authentication."
          />
        )}

        <div className="rounded-xl border border-[var(--bdv-border)] bg-[var(--bdv-surface)] p-6 shadow-[var(--bdv-shadow-card)]">
          {children}
        </div>
      </div>
    </div>
  );
}
