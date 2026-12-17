import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import { fetchProjectAgents } from '../../services/agent.service.js';

export const loadProjectAgents = createAsyncThunk(
  'agents/loadProjectAgents',
  async (projectId, { rejectWithValue }) => {
    try {
      return await fetchProjectAgents(projectId);
    } catch (err) {
      return rejectWithValue(err.message || 'Failed to load agents');
    }
  }
);

const agentsSlice = createSlice({
  name: 'agents',
  initialState: {
    items: [],
    status: 'idle',
    refreshing: false,
    error: null,
    lastFetchedAt: null
  },
  reducers: {},
  extraReducers: (builder) => {
    builder
      .addCase(loadProjectAgents.pending, (state) => {
        if (state.items.length > 0) state.refreshing = true;
        else state.status = 'loading';
        state.error = null;
      })
      .addCase(loadProjectAgents.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.refreshing = false;
        state.items = action.payload.agents || [];
        state.lastFetchedAt = new Date().toISOString();
      })
      .addCase(loadProjectAgents.rejected, (state, action) => {
        state.status = state.items.length > 0 ? 'succeeded' : 'failed';
        state.refreshing = false;
        state.error = action.payload || 'Failed to load agents';
      });
  }
});

export default agentsSlice.reducer;
