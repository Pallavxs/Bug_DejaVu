import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import { cognitoAuthService } from '../../services/cognitoAuth.service.js';

export const initializeAuth = createAsyncThunk('auth/initializeAuth', async () => {
  if (!cognitoAuthService.isConfigured()) {
    return { configured: false, authenticated: false, user: null };
  }
  const session = await cognitoAuthService.restoreSession();
  return { configured: true, ...session };
});

export const loginUser = createAsyncThunk(
  'auth/loginUser',
  async ({ email, password }, { rejectWithValue }) => {
    try {
      return await cognitoAuthService.login({ email, password });
    } catch (err) {
      return rejectWithValue({
        code: err?.code || 'AuthError',
        message: err?.message || 'Sign in failed',
        email
      });
    }
  }
);

export const registerUser = createAsyncThunk(
  'auth/registerUser',
  async ({ name, email, password }, { rejectWithValue }) => {
    try {
      return await cognitoAuthService.register({ name, email, password });
    } catch (err) {
      return rejectWithValue({
        code: err?.code || 'AuthError',
        message: err?.message || 'Registration failed'
      });
    }
  }
);

export const verifyEmailCode = createAsyncThunk(
  'auth/verifyEmailCode',
  async ({ email, code }, { rejectWithValue }) => {
    try {
      return await cognitoAuthService.confirmEmail({ email, code });
    } catch (err) {
      return rejectWithValue({
        code: err?.code || 'AuthError',
        message: err?.message || 'Verification failed'
      });
    }
  }
);

export const resendVerification = createAsyncThunk(
  'auth/resendVerification',
  async ({ email }, { rejectWithValue }) => {
    try {
      return await cognitoAuthService.resendVerificationCode({ email });
    } catch (err) {
      return rejectWithValue({
        code: err?.code || 'AuthError',
        message: err?.message || 'Failed to resend verification code'
      });
    }
  }
);

export const requestPasswordReset = createAsyncThunk(
  'auth/requestPasswordReset',
  async ({ email }, { rejectWithValue }) => {
    try {
      const res = await cognitoAuthService.forgotPassword({ email });
      return { ...res, email };
    } catch (err) {
      return rejectWithValue({
        code: err?.code || 'AuthError',
        message: err?.message || 'Failed to initiate password reset'
      });
    }
  }
);

export const completePasswordReset = createAsyncThunk(
  'auth/completePasswordReset',
  async ({ email, code, newPassword }, { rejectWithValue }) => {
    try {
      return await cognitoAuthService.confirmPasswordReset({ email, code, newPassword });
    } catch (err) {
      return rejectWithValue({
        code: err?.code || 'AuthError',
        message: err?.message || 'Password reset failed'
      });
    }
  }
);

export const logoutUser = createAsyncThunk('auth/logoutUser', async () => {
  cognitoAuthService.logout();
  return true;
});

const authSlice = createSlice({
  name: 'auth',
  initialState: {
    configured: cognitoAuthService.isConfigured(),
    initialized: !cognitoAuthService.isConfigured(),
    authenticated: false,
    user: null,
    pendingVerificationEmail: '',
    resetEmail: '',
    status: 'idle',
    error: null,
    notice: null
  },
  reducers: {
    clearAuthMessages(state) {
      state.error = null;
      state.notice = null;
    },
    setPendingVerificationEmail(state, action) {
      state.pendingVerificationEmail = action.payload || '';
    },
    sessionExpired(state) {
      state.authenticated = false;
      state.user = null;
      state.status = 'idle';
      state.error = { code: 'SessionExpired', message: 'Your session expired. Please sign in again.' };
    }
  },
  extraReducers: (builder) => {
    builder
      .addCase(initializeAuth.pending, (state) => {
        state.status = 'loading';
      })
      .addCase(initializeAuth.fulfilled, (state, action) => {
        state.initialized = true;
        state.configured = action.payload.configured;
        state.authenticated = action.payload.authenticated;
        state.user = action.payload.user;
        state.status = 'succeeded';
      })
      .addCase(initializeAuth.rejected, (state) => {
        state.initialized = true;
        state.authenticated = false;
        state.user = null;
        state.status = 'failed';
      })
      .addCase(loginUser.pending, (state) => {
        state.status = 'loading';
        state.error = null;
        state.notice = null;
      })
      .addCase(loginUser.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.authenticated = true;
        state.user = action.payload.user;
        state.pendingVerificationEmail = '';
        state.error = null;
      })
      .addCase(loginUser.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.payload || { code: 'AuthError', message: 'Sign in failed' };
        if (action.payload?.code === 'UserNotConfirmedException' && action.payload?.email) {
          state.pendingVerificationEmail = action.payload.email;
        }
      })
      .addCase(registerUser.pending, (state) => {
        state.status = 'loading';
        state.error = null;
        state.notice = null;
      })
      .addCase(registerUser.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.pendingVerificationEmail = action.payload.email;
        state.notice = action.payload.userConfirmed
          ? 'Account created. You can sign in now.'
          : `Verification code sent to ${action.payload.delivery}.`;
      })
      .addCase(registerUser.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.payload || { code: 'AuthError', message: 'Registration failed' };
      })
      .addCase(verifyEmailCode.pending, (state) => {
        state.status = 'loading';
        state.error = null;
        state.notice = null;
      })
      .addCase(verifyEmailCode.fulfilled, (state) => {
        state.status = 'succeeded';
        state.pendingVerificationEmail = '';
        state.notice = 'Email verified. Sign in with your credentials.';
      })
      .addCase(verifyEmailCode.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.payload || { code: 'AuthError', message: 'Verification failed' };
      })
      .addCase(resendVerification.fulfilled, (state, action) => {
        state.notice = `New verification code sent to ${action.payload.delivery}.`;
      })
      .addCase(resendVerification.rejected, (state, action) => {
        state.error = action.payload || { code: 'AuthError', message: 'Failed to resend code' };
      })
      .addCase(requestPasswordReset.pending, (state) => {
        state.status = 'loading';
        state.error = null;
        state.notice = null;
      })
      .addCase(requestPasswordReset.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.resetEmail = action.payload.email;
        state.notice = `Password reset code sent to ${action.payload.delivery}.`;
      })
      .addCase(requestPasswordReset.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.payload || { code: 'AuthError', message: 'Password reset failed' };
      })
      .addCase(completePasswordReset.pending, (state) => {
        state.status = 'loading';
        state.error = null;
        state.notice = null;
      })
      .addCase(completePasswordReset.fulfilled, (state) => {
        state.status = 'succeeded';
        state.resetEmail = '';
        state.notice = 'Password updated. You can now sign in.';
      })
      .addCase(completePasswordReset.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.payload || { code: 'AuthError', message: 'Password reset failed' };
      })
      .addCase(logoutUser.fulfilled, (state) => {
        state.authenticated = false;
        state.user = null;
        state.status = 'idle';
        state.error = null;
      });
  }
});

export const { clearAuthMessages, setPendingVerificationEmail, sessionExpired } = authSlice.actions;
export default authSlice.reducer;
