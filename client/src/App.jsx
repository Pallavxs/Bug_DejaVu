import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { ROUTES } from './constants/routes.js';
import { ThemeProvider } from './context/ThemeContext.jsx';
import { AppLayout } from './layouts/AppLayout.jsx';
import { OverviewPage } from './features/dashboard/OverviewPage.jsx';
import { ProjectsPage } from './features/projects/ProjectsPage.jsx';
import { SourcesPage } from './features/sources/SourcesPage.jsx';
import { LiveLogsPage } from './features/logs/LiveLogsPage.jsx';
import { IncidentsPage } from './features/incidents/IncidentsPage.jsx';
import { IncidentDetailPage } from './features/incidents/IncidentDetailPage.jsx';
import { InvestigationsPage } from './features/investigations/InvestigationsPage.jsx';
import { AgentMonitorPage } from './features/agents/AgentMonitorPage.jsx';
import { SettingsPage } from './features/settings/SettingsPage.jsx';
import { ProtectedRoute, PublicOnlyRoute } from './features/auth/ProtectedRoute.jsx';
import { LoginPage } from './features/auth/LoginPage.jsx';
import { RegisterPage } from './features/auth/RegisterPage.jsx';
import { VerifyEmailPage } from './features/auth/VerifyEmailPage.jsx';
import { ForgotPasswordPage } from './features/auth/ForgotPasswordPage.jsx';
import { ResetPasswordPage } from './features/auth/ResetPasswordPage.jsx';

export function AppRoutes() {
  return (
    <ThemeProvider>
      <Routes>
        <Route element={<PublicOnlyRoute />}>
          <Route path={ROUTES.LOGIN} element={<LoginPage />} />
          <Route path={ROUTES.REGISTER} element={<RegisterPage />} />
          <Route path={ROUTES.VERIFY_EMAIL} element={<VerifyEmailPage />} />
          <Route path={ROUTES.FORGOT_PASSWORD} element={<ForgotPasswordPage />} />
          <Route path={ROUTES.RESET_PASSWORD} element={<ResetPasswordPage />} />
        </Route>

        <Route element={<ProtectedRoute />}>
          <Route element={<AppLayout />}>
            <Route path={ROUTES.OVERVIEW} element={<OverviewPage />} />
            <Route path={ROUTES.PROJECTS} element={<ProjectsPage />} />
            <Route path={ROUTES.SOURCES} element={<SourcesPage />} />
            <Route path={ROUTES.LOGS} element={<LiveLogsPage />} />
            <Route path={ROUTES.INCIDENTS} element={<IncidentsPage />} />
            <Route path={ROUTES.INCIDENT_DETAIL} element={<IncidentDetailPage />} />
            <Route path={ROUTES.INVESTIGATIONS} element={<InvestigationsPage />} />
            <Route path={ROUTES.AGENTS} element={<AgentMonitorPage />} />
            <Route path={ROUTES.SETTINGS} element={<SettingsPage />} />
          </Route>
        </Route>
      </Routes>
    </ThemeProvider>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
}

export default App;
