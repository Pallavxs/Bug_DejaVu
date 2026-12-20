import { useEffect } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { initializeAuth } from './authSlice.js';
import { ROUTES } from '../../constants/routes.js';
import { COGNITO_CONFIG } from '../../constants/auth.js';
import { BrandLogo } from '../../components/BrandLogo.jsx';

function AuthLoadingScreen() {
  return (
    <div className="min-h-screen bg-[var(--bdv-bg)] flex flex-col items-center justify-center gap-3">
      <BrandLogo size={44} />
      <p className="text-xs text-[var(--bdv-text-muted)]">Restoring session...</p>
    </div>
  );
}

export function ProtectedRoute() {
  const dispatch = useDispatch();
  const location = useLocation();
  const { initialized, configured, authenticated } = useSelector((state) => state.auth);

  useEffect(() => {
    if (!initialized) {
      dispatch(initializeAuth());
    }
  }, [dispatch, initialized]);

  if (!initialized) {
    return <AuthLoadingScreen />;
  }

  const enforceAuth = configured || COGNITO_CONFIG.REQUIRE_AUTH;
  if (enforceAuth && !authenticated) {
    return <Navigate to={ROUTES.LOGIN} state={{ from: location }} replace />;
  }

  return <Outlet />;
}

export function PublicOnlyRoute({ children }) {
  const dispatch = useDispatch();
  const location = useLocation();
  const { initialized, authenticated } = useSelector((state) => state.auth);

  useEffect(() => {
    if (!initialized) {
      dispatch(initializeAuth());
    }
  }, [dispatch, initialized]);

  if (!initialized) {
    return <AuthLoadingScreen />;
  }

  if (authenticated) {
    const redirectTo = location.state?.from?.pathname
      ? `${location.state.from.pathname}${location.state.from.search || ''}`
      : ROUTES.OVERVIEW;
    return <Navigate to={redirectTo} replace />;
  }

  return children || <Outlet />;
}
