import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import { fetchIncidentAnalysis } from '../../services/analysis.service.js';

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

const investigationsSlice = createSlice({
  name: 'investigations',
  initialState: {
    byIncidentId: {},
    status: 'idle',
    error: null,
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
      });
  }
});

export default investigationsSlice.reducer;
