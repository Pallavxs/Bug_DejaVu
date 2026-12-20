import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import { fetchHealthStatus } from '../../services/health.service.js';

export const loadSystemHealth = createAsyncThunk(
  'health/loadSystemHealth',
  async (options = {}, { rejectWithValue }) => {
    const startedAt = Date.now();
    try {
      const payload = await fetchHealthStatus(options);
      return {
        payload,
        clientLatencyMs: Date.now() - startedAt
      };
    } catch (error) {
      return rejectWithValue({
        message: error.message || 'Failed to fetch backend health',
        clientLatencyMs: Date.now() - startedAt
      });
    }
  }
);

const healthSlice = createSlice({
  name: 'health',
  initialState: {
    data: null,
    activeRequestId: null,
    status: 'idle',
    refreshing: false,
    error: null,
    lastCheckedAt: null,
    clientLatencyMs: null
  },
  reducers: {},
  extraReducers: (builder) => {
    builder
      .addCase(loadSystemHealth.pending, (state, action) => {
        state.activeRequestId = action.meta.requestId;
        if (state.data) {
          state.refreshing = true;
        } else {
          state.status = 'loading';
        }
        state.error = null;
      })
      .addCase(loadSystemHealth.fulfilled, (state, action) => {
        if (state.activeRequestId && action.meta.requestId !== state.activeRequestId) {
          return;
        }
        state.status = 'succeeded';
        state.refreshing = false;
        state.data = action.payload?.payload ?? action.payload;
        state.clientLatencyMs = action.payload?.clientLatencyMs ?? null;
        state.lastCheckedAt = new Date().toISOString();
      })
      .addCase(loadSystemHealth.rejected, (state, action) => {
        if (state.activeRequestId && action.meta.requestId !== state.activeRequestId) {
          return;
        }
        state.status = state.data ? 'succeeded' : 'failed';
        state.refreshing = false;
        state.error =
          typeof action.payload === 'string'
            ? action.payload
            : action.payload?.message || 'Unable to reach backend';
        state.clientLatencyMs = action.payload?.clientLatencyMs ?? null;
        state.lastCheckedAt = new Date().toISOString();
      });
  }
});

export default healthSlice.reducer;
