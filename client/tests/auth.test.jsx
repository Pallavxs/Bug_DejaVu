import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { createCognitoAuthService, mapCognitoError } from '../src/services/cognitoAuth.service.js';
import { apiRequest, configureApiAuth } from '../src/services/apiClient.js';
import { createAppStore } from '../src/store/index.js';
import { AppRoutes } from '../src/App.jsx';
import { validateEmail, validatePassword } from '../src/constants/auth.js';
import { logoutUser, sessionExpired } from '../src/features/auth/authSlice.js';

afterEach(() => {
  cleanup();
  configureApiAuth({});
});

function createMockCognitoClient(behavior = {}) {
  const calls = { signUp: 0, confirm: 0, resend: 0, signIn: 0, reset: 0, confirmReset: 0, signOut: 0 };

  const client = {
    async signUp({ username }) {
      calls.signUp += 1;
      if (behavior.signUpError) throw behavior.signUpError;
      return {
        isSignUpComplete: Boolean(behavior.userConfirmed),
        nextStep: {
          signUpStep: behavior.userConfirmed ? 'DONE' : 'CONFIRM_SIGN_UP',
          codeDeliveryDetails: { destination: username }
        }
      };
    },
    async confirmSignUp() {
      calls.confirm += 1;
      if (behavior.confirmError) throw behavior.confirmError;
      return { isSignUpComplete: true };
    },
    async resendSignUpCode({ username }) {
      calls.resend += 1;
      return { destination: username };
    },
    async signIn() {
      calls.signIn += 1;
      if (behavior.loginError) throw behavior.loginError;
      if (behavior.unconfirmedOnSignIn) {
        return { isSignedIn: false, nextStep: { signInStep: 'CONFIRM_SIGN_UP' } };
      }
      return { isSignedIn: true, nextStep: { signInStep: 'DONE' } };
    },
    async resetPassword({ username }) {
      calls.reset += 1;
      return { nextStep: { codeDeliveryDetails: { destination: username } } };
    },
    async confirmResetPassword() {
      calls.confirmReset += 1;
      if (behavior.resetError) throw behavior.resetError;
    },
    async fetchAuthSession({ forceRefresh } = {}) {
      if (behavior.sessionError) throw behavior.sessionError;
      if (forceRefresh && behavior.refreshError) throw behavior.refreshError;
      return behavior.session;
    },
    async signOut() {
      calls.signOut += 1;
    }
  };

  return { calls, createClient: () => client };
}

function makeMockSession({ valid = true, accessJwt = 'access-jwt-123', email = 'ada@example.com', name = 'Ada' } = {}) {
  if (!valid) return { tokens: undefined };
  return {
    userSub: 'sub-123',
    tokens: {
      accessToken: {
        payload: { sub: 'sub-123' },
        toString: () => accessJwt
      },
      idToken: {
        payload: { sub: 'sub-123', email, name }
      }
    }
  };
}

describe('Cognito Authentication & Protected Routes', () => {
  it('1 & 2. validates email/password policy, registers user, and maps duplicate email error', async () => {
    assert.ok(validateEmail('bad-email'));
    assert.equal(validateEmail('ada@example.com'), '');
    assert.ok(validatePassword('short'));
    assert.equal(validatePassword('StrongPass!123'), '');

    const { createClient } = createMockCognitoClient({ userConfirmed: false });
    const svc = createCognitoAuthService({ userPoolId: 'us-east-1_abc', clientId: 'client123', createClient });
    const reg = await svc.register({ name: 'Ada', email: 'Ada@Example.com', password: 'StrongPass!123' });
    assert.equal(reg.userConfirmed, false);
    assert.equal(reg.email, 'ada@example.com');

    const dup = createMockCognitoClient({ signUpError: { name: 'UsernameExistsException' } });
    const dupSvc = createCognitoAuthService({
      userPoolId: 'us-east-1_abc',
      clientId: 'client123',
      createClient: dup.createClient
    });
    await assert.rejects(
      () => dupSvc.register({ name: 'Ada', email: 'ada@example.com', password: 'StrongPass!123' }),
      (err) => err.code === 'UsernameExistsException' && /already exists/i.test(err.message)
    );
  });

  it('3 & 12. handles email verification, resend code, and forgot/reset password flows', async () => {
    const { createClient, calls } = createMockCognitoClient();
    const svc = createCognitoAuthService({ userPoolId: 'us-east-1_abc', clientId: 'client123', createClient });

    const ver = await svc.confirmEmail({ email: 'ada@example.com', code: '123456' });
    assert.equal(ver.confirmed, true);
    await svc.resendVerificationCode({ email: 'ada@example.com' });
    const forgot = await svc.forgotPassword({ email: 'ada@example.com' });
    assert.equal(forgot.sent, true);
    const reset = await svc.confirmPasswordReset({
      email: 'ada@example.com',
      code: '654321',
      newPassword: 'NewStrongPass!123'
    });
    assert.equal(reset.reset, true);
    assert.equal(calls.confirm, 1);
    assert.equal(calls.resend, 1);
    assert.equal(calls.reset, 1);
    assert.equal(calls.confirmReset, 1);
  });

  it('4, 5, 6, 10 & 11. handles login, invalid credentials, session restoration, expired sessions, and logout', async () => {
    const session = makeMockSession({ valid: true });
    const { createClient, calls } = createMockCognitoClient({ session });
    const svc = createCognitoAuthService({ userPoolId: 'us-east-1_abc', clientId: 'client123', createClient });

    const loginRes = await svc.login({ email: 'ada@example.com', password: 'StrongPass!123' });
    assert.equal(loginRes.authenticated, true);
    assert.equal(loginRes.user.email, 'ada@example.com');

    const restored = await svc.restoreSession();
    assert.equal(restored.authenticated, true);
    assert.equal(await svc.getAccessToken(), 'access-jwt-123');

    await svc.logout();
    assert.equal(calls.signOut, 1);

    // Invalid credentials
    const badCreds = createMockCognitoClient({ loginError: { name: 'NotAuthorizedException' } });
    const badSvc = createCognitoAuthService({
      userPoolId: 'us-east-1_abc',
      clientId: 'client123',
      createClient: badCreds.createClient
    });
    await assert.rejects(
      () => badSvc.login({ email: 'ada@example.com', password: 'wrong' }),
      (err) => err.code === 'NotAuthorizedException'
    );

    // Expired session
    const expired = createMockCognitoClient({ session: makeMockSession({ valid: false }) });
    const expSvc = createCognitoAuthService({
      userPoolId: 'us-east-1_abc',
      clientId: 'client123',
      createClient: expired.createClient
    });
    const expRes = await expSvc.restoreSession();
    assert.equal(expRes.authenticated, false);
    assert.equal(expRes.user, null);
  });

  it('8 & 9. attaches Bearer token to protected endpoints, skips public health, and handles 401 refresh without loops', async () => {
    let refreshCount = 0;
    let expiredCount = 0;
    const seenAuthHeaders = [];

    configureApiAuth({
      getAccessToken: async () => 'token-initial',
      refreshSession: async () => {
        refreshCount += 1;
        return 'token-refreshed';
      },
      onSessionExpired: () => {
        expiredCount += 1;
      }
    });

    await apiRequest('/v1/health', {}, async (_url, opts) => {
      seenAuthHeaders.push(opts.headers.Authorization || null);
      return { ok: true, status: 200, json: async () => ({ status: 'ok' }) };
    });
    assert.equal(seenAuthHeaders[0], null);

    let attempt = 0;
    const data = await apiRequest('/v1/projects', {}, async (_url, opts) => {
      attempt += 1;
      seenAuthHeaders.push(opts.headers.Authorization);
      if (attempt === 1) {
        return { ok: false, status: 401, json: async () => ({ error: { message: 'Expired' } }) };
      }
      return { ok: true, status: 200, json: async () => ({ projects: [] }) };
    });
    assert.deepEqual(data, { projects: [] });
    assert.equal(refreshCount, 1);
    assert.equal(seenAuthHeaders[1], 'Bearer token-initial');
    assert.equal(seenAuthHeaders[2], 'Bearer token-refreshed');
    assert.equal(expiredCount, 0);

    await assert.rejects(
      () =>
        apiRequest('/v1/projects', {}, async () => ({
          ok: false,
          status: 401,
          json: async () => ({ error: { message: 'Invalid token' } })
        })),
      (err) => err.status === 401
    );
    assert.equal(refreshCount, 2);
    assert.equal(expiredCount, 1);
  });

  it('7. ProtectedRoute redirects unauthenticated users to /login when auth is configured', async () => {
    const store = createAppStore({
      auth: {
        configured: true,
        initialized: true,
        authenticated: false,
        user: null,
        pendingVerificationEmail: '',
        resetEmail: '',
        status: 'idle',
        error: null,
        notice: null
      }
    });

    render(
      <Provider store={store}>
        <MemoryRouter initialEntries={['/incidents']}>
          <AppRoutes />
        </MemoryRouter>
      </Provider>
    );

    await waitFor(() => {
      assert.ok(screen.getByText(/Sign in to Bug_DejaVu/i));
    });
  });

  it('authSlice handles sessionExpired and logoutUser state transitions cleanly', async () => {
    const store = createAppStore({
      auth: {
        configured: true,
        initialized: true,
        authenticated: true,
        user: { sub: 'u1', email: 'ada@example.com', name: 'Ada' },
        pendingVerificationEmail: '',
        resetEmail: '',
        status: 'succeeded',
        error: null,
        notice: null
      }
    });

    store.dispatch(sessionExpired());
    assert.equal(store.getState().auth.authenticated, false);
    assert.equal(store.getState().auth.user, null);
    assert.equal(store.getState().auth.error.code, 'SessionExpired');

    await store.dispatch(logoutUser());
    assert.equal(store.getState().auth.authenticated, false);
    assert.equal(mapCognitoError({ name: 'UserNotConfirmedException' }).code, 'UserNotConfirmedException');
  });
});
