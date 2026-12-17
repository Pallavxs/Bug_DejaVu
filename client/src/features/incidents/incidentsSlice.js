import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import { fetchIncidentById, fetchProjectIncidents } from '../../services/incident.service.js';

export const loadProjectIncidents = createAsyncThunk(
  'incidents/loadProjectIncidents',
  async ({ projectId, params = {} }, { rejectWithValue }) => {
    try {
      return await fetchProjectIncidents(projectId, params);
    } catch (err) {
      return rejectWithValue(err.message || 'Failed to load incidents');
    }
  }
);

export const loadIncidentDetail = createAsyncThunk(
  'incidents/loadIncidentDetail',
  async (incidentId, { rejectWithValue }) => {
    try {
      return await fetchIncidentById(incidentId);
    } catch (err) {
      return rejectWithValue(err.message || 'Failed to load incident details');
    }
  }
);

const incidentsSlice = createSlice({
  name: 'incidents',
  initialState: {
    items: [],
    selectedIncident: null,
    filters: {
      severity: '',
      status: '',
      search: ''
    },
    status: 'idle',
    refreshing: false,
    error: null,
    detailStatus: 'idle',
    detailError: null,
    lastFetchedAt: null
  },
  reducers: {
    setIncidentFilters(state, action) {
      state.filters = { ...state.filters, ...action.payload };
    }
  },
  extraReducers: (builder) => {
    builder
      .addCase(loadProjectIncidents.pending, (state) => {
        if (state.items.length > 0) state.refreshing = true;
        else state.status = 'loading';
        state.error = null;
      })
      .addCase(loadProjectIncidents.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.refreshing = false;
        state.items = action.payload.incidents || [];
        state.lastFetchedAt = new Date().toISOString();
      })
      .addCase(loadProjectIncidents.rejected, (state, action) => {
        state.status = state.items.length > 0 ? 'succeeded' : 'failed';
        state.refreshing = false;
        state.error = action.payload || 'Failed to load incidents';
      })
      .addCase(loadIncidentDetail.pending, (state) => {
        state.detailStatus = 'loading';
        state.detailError = null;
      })
      .addCase(loadIncidentDetail.fulfilled, (state, action) => {
        state.detailStatus = 'succeeded';
        state.selectedIncident = action.payload;
      })
      .addCase(loadIncidentDetail.rejected, (state, action) => {
        state.detailStatus = 'failed';
        state.detailError = action.payload || 'Failed to load incident detail';
      });
  }
});

export const { setIncidentFilters } = incidentsSlice.actions;
export default incidentsSlice.reducer;
