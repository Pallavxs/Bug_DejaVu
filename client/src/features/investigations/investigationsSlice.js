import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import {
  createClientCorrelationId,
  fetchIncidentAnalysis,
  fetchProjectInvestigations,
  retryIncidentAnalysis,
  triggerIncidentAnalysis
} from '../../services/analysis.service.js';

function toErrorPayload(err, fallbackMessage) {
  return {
    message: err?.message || fallbackMessage,
    code: err?.code || 'ERROR',
    status: err?.status || 0
  };
}

export const loadProjectInvestigations = createAsyncThunk(
  'investigations/loadProjectInvestigations',
  async ({ projectId, params = {} }, { rejectWithValue }) => {
    try {
      return await fetchProjectInvestigations(projectId, params);
    } catch (err) {
      return rejectWithValue(toErrorPayload(err, 'Failed to load AI investigation feed'));
    }
  }
);

export const retryInvestigation = createAsyncThunk(
  'investigations/retryInvestigation',
  async (incidentId, { rejectWithValue }) => {
    try {
      return await retryIncidentAnalysis(incidentId);
    } catch (err) {
      return rejectWithValue(toErrorPayload(err, 'Failed to retry AI investigation'));
    }
  }
);

export const loadIncidentAnalysis = createAsyncThunk(
  'investigations/loadIncidentAnalysis',
  async (incidentId, { rejectWithValue }) => {
    try {
      return await fetchIncidentAnalysis(incidentId);
    } catch (err) {
      return rejectWithValue(toErrorPayload(err, 'Failed to load AI analysis'));
    }
  }
);

export const runIncidentAnalysis = createAsyncThunk(
  'investigations/runIncidentAnalysis',
  async (incidentId, { rejectWithValue }) => {
    const correlationId = createClientCorrelationId();
    if (typeof console !== 'undefined') {
      console.info(
        JSON.stringify({
          timestamp: new Date().toISOString(),
          level: 'info',
          component: 'FRONTEND_AI',
          event: 'investigation.user_initiated',
          incidentId,
          correlationId
        })
      );
    }
    try {
      return await triggerIncidentAnalysis(incidentId, correlationId);
    } catch (err) {
      return rejectWithValue(toErrorPayload(err, 'Failed to run AI investigation'));
    }
  }
);

const investigationsSlice = createSlice({
  name: 'investigations',
  initialState: {
    byIncidentId: {},
    feedItems: [],
    summary: {
      totalIncidents: 0,
      activeIncidents: 0,
      queued: 0,
      investigating: 0,
      completed: 0,
      failed: 0,
      monitoredServices: []
    },
    feedStatus: 'idle',
    feedError: null,
    status: 'idle',
    error: null,
    runningStatus: 'idle',
    runningError: null,
    retryingByIncidentId: {},
    lastCorrelationId: null,
    lastFetchedAt: null
  },
  reducers: {},
  extraReducers: (builder) => {
    builder
      .addCase(loadProjectInvestigations.pending, (state) => {
        if (state.feedStatus === 'idle') state.feedStatus = 'loading';
        state.feedError = null;
      })
      .addCase(loadProjectInvestigations.fulfilled, (state, action) => {
        state.feedStatus = 'succeeded';
        state.feedItems = action.payload.investigations || [];
        if (action.payload.summary) {
          state.summary = action.payload.summary;
        }
        state.lastFetchedAt = new Date().toISOString();
      })
      .addCase(loadProjectInvestigations.rejected, (state, action) => {
        state.feedStatus = 'failed';
        state.feedError = action.payload || 'Failed to load AI investigation feed';
      })
      .addCase(retryInvestigation.pending, (state, action) => {
        if (action.meta.arg) {
          state.retryingByIncidentId[action.meta.arg] = true;
        }
      })
      .addCase(retryInvestigation.fulfilled, (state, action) => {
        if (action.meta.arg) {
          delete state.retryingByIncidentId[action.meta.arg];
        }
        const idx = state.feedItems.findIndex((i) => i.incidentId === action.payload.incidentId);
        if (idx !== -1) {
          state.feedItems[idx].aiJobStatus = 'queued';
        }
      })
      .addCase(retryInvestigation.rejected, (state, action) => {
        if (action.meta.arg) {
          delete state.retryingByIncidentId[action.meta.arg];
        }
        state.runningError = action.payload || { message: 'Failed to retry AI investigation', code: 'ERROR', status: 0 };
      })
      .addCase(loadIncidentAnalysis.pending, (state) => {
        state.status = 'loading';
        state.error = null;
      })
      .addCase(loadIncidentAnalysis.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.byIncidentId[action.payload.incidentId] = action.payload;
        state.lastFetchedAt = new Date().toISOString();
      })
      .addCase(loadIncidentAnalysis.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.payload || 'Failed to load AI analysis';
      })
      .addCase(runIncidentAnalysis.pending, (state) => {
        state.runningStatus = 'loading';
        state.runningError = null;
      })
      .addCase(runIncidentAnalysis.fulfilled, (state, action) => {
        state.runningStatus = 'succeeded';
        if (action.payload?.latest) {
          state.byIncidentId[action.payload.incidentId] = action.payload;
        }
        const idx = state.feedItems.findIndex((i) => i.incidentId === action.payload?.incidentId);
        if (idx !== -1 && action.payload?.status) {
          state.feedItems[idx].aiJobStatus = action.payload.status;
        }
        state.lastCorrelationId = action.payload?.correlationId || null;
        state.lastFetchedAt = new Date().toISOString();
      })
      .addCase(runIncidentAnalysis.rejected, (state, action) => {
        state.runningStatus = 'failed';
        state.runningError = action.payload || 'Failed to run AI investigation';
      });
  }
});

export default investigationsSlice.reducer;
