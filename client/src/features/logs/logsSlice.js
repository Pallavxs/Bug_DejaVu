import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import { fetchProjectLogs } from '../../services/log.service.js';

export const loadProjectLogs = createAsyncThunk(
  'logs/loadProjectLogs',
  async ({ projectId, params = {}, append = false }, { rejectWithValue }) => {
    try {
      const data = await fetchProjectLogs(projectId, params);
      return { ...data, append };
    } catch (err) {
      return rejectWithValue(err.message || 'Failed to load logs');
    }
  }
);

const logsSlice = createSlice({
  name: 'logs',
  initialState: {
    items: [],
    facets: null,
    nextToken: null,
    filters: {
      service: '',
      level: '',
      incidentId: '',
      from: '',
      to: '',
      search: ''
    },
    status: 'idle',
    refreshing: false,
    error: null,
    lastFetchedAt: null
  },
  reducers: {
    setLogFilters(state, action) {
      state.filters = { ...state.filters, ...action.payload };
    },
    clearLogs(state) {
      state.items = [];
      state.facets = null;
      state.nextToken = null;
      state.status = 'idle';
      state.error = null;
    }
  },
  extraReducers: (builder) => {
    builder
      .addCase(loadProjectLogs.pending, (state, action) => {
        if (state.items.length > 0 && !action.meta.arg?.append) {
          state.refreshing = true;
        } else {
          state.status = 'loading';
        }
        state.error = null;
      })
      .addCase(loadProjectLogs.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.refreshing = false;
        const incoming = action.payload.logs || [];
        if (action.payload.append) {
          const seen = new Set(state.items.map((l) => l.eventId));
          state.items.push(...incoming.filter((l) => !seen.has(l.eventId)));
        } else {
          state.items = incoming;
        }
        if (action.payload.facets) {
          state.facets = action.payload.facets;
        }
        state.nextToken = action.payload.nextToken || null;
        state.lastFetchedAt = new Date().toISOString();
      })
      .addCase(loadProjectLogs.rejected, (state, action) => {
        state.status = state.items.length > 0 ? 'succeeded' : 'failed';
        state.refreshing = false;
        if (!action.meta.arg?.append) {
          state.facets = null;
        }
        state.error = action.payload || 'Failed to load logs';
      });
  }
});

export const { setLogFilters, clearLogs } = logsSlice.actions;
export default logsSlice.reducer;
