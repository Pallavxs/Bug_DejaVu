import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import { fetchHealthStatus } from '../../services/health.service.js';

export const loadSystemHealth = createAsyncThunk(
  'health/loadSystemHealth',
  async (_, { rejectWithValue }) => {
    try {
      return await fetchHealthStatus();
    } catch (error) {
      return rejectWithValue(error.message || 'Failed to fetch backend health');
    }
  }
);

const healthSlice = createSlice({
  name: 'health',
  initialState: {
    data: null,
    status: 'idle',
    refreshing: false,
    error: null,
    lastCheckedAt: null
  },
  reducers: {},
  extraReducers: (builder) => {
    builder
      .addCase(loadSystemHealth.pending, (state) => {
        if (state.data) {
          state.refreshing = true;
        } else {
          state.status = 'loading';
        }
        state.error = null;
      })
      .addCase(loadSystemHealth.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.refreshing = false;
        state.data = action.payload;
        state.lastCheckedAt = new Date().toISOString();
      })
      .addCase(loadSystemHealth.rejected, (state, action) => {
        state.status = state.data ? 'succeeded' : 'failed';
        state.refreshing = false;
        state.error = action.payload || 'Unable to reach backend';
        state.lastCheckedAt = new Date().toISOString();
      });
  }
});

export default healthSlice.reducer;
