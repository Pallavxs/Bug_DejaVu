import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import {
  fetchIncidentAnalysis,
  triggerIncidentAnalysis
} from '../../services/analysis.service.js';

export const loadIncidentAnalysis = createAsyncThunk(
  'investigations/loadIncidentAnalysis',
  async (incidentId, { rejectWithValue }) => {
    try {
      return await fetchIncidentAnalysis(incidentId);
    } catch (err) {
      return rejectWithValue(err.message || 'Failed to load AI analysis');
    }
  }
);

export const runIncidentAnalysis = createAsyncThunk(
  'investigations/runIncidentAnalysis',
  async (incidentId, { rejectWithValue }) => {
    try {
      return await triggerIncidentAnalysis(incidentId);
    } catch (err) {
      return rejectWithValue(err.message || 'Failed to run AI investigation');
    }
  }
);

const investigationsSlice = createSlice({
  name: 'investigations',
  initialState: {
    byIncidentId: {},
    status: 'idle',
    error: null,
    runningStatus: 'idle',
    runningError: null,
    lastFetchedAt: null
  },
  reducers: {},
  extraReducers: (builder) => {
    builder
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
        state.byIncidentId[action.payload.incidentId] = action.payload;
        state.lastFetchedAt = new Date().toISOString();
      })
      .addCase(runIncidentAnalysis.rejected, (state, action) => {
        state.runningStatus = 'failed';
        state.runningError = action.payload || 'Failed to run AI investigation';
      });
  }
});

export default investigationsSlice.reducer;
