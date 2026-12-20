import { createCognitoAuth } from 'amazon-cognito-identity-js';
import { COGNITO_CONFIG, isCognitoConfigured } from '../constants/auth.js';

export function mapCognitoError(err) {
  const code = err?.name || err?.code || 'AuthError';
  const rawMessage = err?.message || 'Authentication failed';

  switch (code) {
    case 'UsernameExistsException':
      return { code, message: 'An account with this email already exists.' };
    case 'InvalidPasswordException':
      return {
        code,
        message:
          'Password does not meet security requirements (12+ chars, upper, lower, number, symbol).'
      };
    case 'NotAuthorizedException':
      return { code, message: 'Incorrect email or password.' };
    case 'UserNotFoundException':
      return { code, message: 'No account found for this email address.' };
    case 'UserNotConfirmedException':
      return { code, message: 'Please verify your email address before signing in.' };
    case 'CodeMismatchException':
      return { code, message: 'Invalid verification code. Please check and try again.' };
    case 'ExpiredCodeException':
      return { code, message: 'Verification code has expired. Request a new code.' };
    case 'LimitExceededException':
    case 'TooManyRequestsException':
      return { code, message: 'Too many attempts. Please wait a moment and try again.' };
    default:
      return { code, message: rawMessage };
  }
}

function extractUserFromSession(session) {
  const idPayload = session?.tokens?.idToken?.payload || {};
  const accessPayload = session?.tokens?.accessToken?.payload || {};
  return {
    sub: session?.userSub || idPayload.sub || accessPayload.sub || null,
    email: typeof idPayload.email === 'string' ? idPayload.email : null,
    name:
      (typeof idPayload.name === 'string' && idPayload.name) ||
      (typeof idPayload.email === 'string' ? idPayload.email : 'Operator')
  };
}

export function createCognitoAuthService({
  userPoolId = COGNITO_CONFIG.USER_POOL_ID,
  clientId = COGNITO_CONFIG.CLIENT_ID,
  region = COGNITO_CONFIG.REGION,
  createClient = createCognitoAuth
} = {}) {
  const configured = isCognitoConfigured({ USER_POOL_ID: userPoolId, CLIENT_ID: clientId });
  const client = configured
    ? createClient({
        userPoolId,
        clientId,
        ...(region ? { region } : {})
      })
    : null;

  function requireClient() {
    if (!client) {
      const err = new Error(
        'Amazon Cognito is not configured. Set VITE_COGNITO_USER_POOL_ID and VITE_COGNITO_CLIENT_ID.'
      );
      err.code = 'CognitoNotConfigured';
      throw err;
    }
    return client;
  }

  return {
    isConfigured() {
      return Boolean(client);
    },

    async register({ name, email, password }) {
      const auth = requireClient();
      const normalizedEmail = String(email || '').trim().toLowerCase();
      try {
        const result = await auth.signUp({
          username: normalizedEmail,
          password,
          options: {
            userAttributes: {
              email: normalizedEmail,
              name: String(name || '').trim()
            }
          }
        });
        return {
          userConfirmed: Boolean(result?.isSignUpComplete),
          email: normalizedEmail,
          delivery: result?.nextStep?.codeDeliveryDetails?.destination || normalizedEmail
        };
      } catch (err) {
        throw mapCognitoError(err);
      }
    },

    async confirmEmail({ email, code }) {
      const auth = requireClient();
      const normalizedEmail = String(email || '').trim().toLowerCase();
      try {
        await auth.confirmSignUp({
          username: normalizedEmail,
          confirmationCode: String(code || '').trim()
        });
        return { confirmed: true, email: normalizedEmail };
      } catch (err) {
        throw mapCognitoError(err);
      }
    },

    async resendVerificationCode({ email }) {
      const auth = requireClient();
      const normalizedEmail = String(email || '').trim().toLowerCase();
      try {
        const result = await auth.resendSignUpCode({ username: normalizedEmail });
        return { sent: true, delivery: result?.destination || normalizedEmail };
      } catch (err) {
        throw mapCognitoError(err);
      }
    },

    async login({ email, password }) {
      const auth = requireClient();
      const normalizedEmail = String(email || '').trim().toLowerCase();
      try {
        const result = await auth.signIn({
          username: normalizedEmail,
          password,
          options: { authFlowType: 'USER_SRP_AUTH' }
        });
        if (result?.nextStep?.signInStep === 'CONFIRM_SIGN_UP') {
          throw mapCognitoError({ name: 'UserNotConfirmedException' });
        }
        const session = await auth.fetchAuthSession();
        if (!session?.tokens?.accessToken) {
          throw mapCognitoError({ name: 'NotAuthorizedException', message: 'No session tokens returned' });
        }
        return {
          authenticated: true,
          user: extractUserFromSession(session)
        };
      } catch (err) {
        if (err?.code && err?.message && !err?.name) throw err;
        throw mapCognitoError(err);
      }
    },

    async forgotPassword({ email }) {
      const auth = requireClient();
      const normalizedEmail = String(email || '').trim().toLowerCase();
      try {
        const result = await auth.resetPassword({ username: normalizedEmail });
        return {
          sent: true,
          delivery: result?.nextStep?.codeDeliveryDetails?.destination || normalizedEmail
        };
      } catch (err) {
        throw mapCognitoError(err);
      }
    },

    async confirmPasswordReset({ email, code, newPassword }) {
      const auth = requireClient();
      const normalizedEmail = String(email || '').trim().toLowerCase();
      try {
        await auth.confirmResetPassword({
          username: normalizedEmail,
          confirmationCode: String(code || '').trim(),
          newPassword
        });
        return { reset: true };
      } catch (err) {
        throw mapCognitoError(err);
      }
    },

    async restoreSession() {
      if (!client) {
        return { authenticated: false, user: null };
      }
      try {
        const session = await client.fetchAuthSession();
        if (!session?.tokens?.accessToken) {
          return { authenticated: false, user: null };
        }
        return {
          authenticated: true,
          user: extractUserFromSession(session)
        };
      } catch {
        return { authenticated: false, user: null };
      }
    },

    async getAccessToken() {
      if (!client) return null;
      try {
        const session = await client.fetchAuthSession();
        return session?.tokens?.accessToken?.toString?.() || null;
      } catch {
        return null;
      }
    },

    async refreshSession() {
      if (!client) return null;
      try {
        const session = await client.fetchAuthSession({ forceRefresh: true });
        return session?.tokens?.accessToken?.toString?.() || null;
      } catch {
        return null;
      }
    },

    async logout() {
      if (!client) return;
      try {
        await client.signOut();
      } catch {
        // Ignore signOut errors when local session is already cleared
      }
    }
  };
}

export const cognitoAuthService = createCognitoAuthService();
