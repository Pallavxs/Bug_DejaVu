import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import { createProject, fetchProjects } from '../../services/project.service.js';

export const loadProjects = createAsyncThunk(
  'projects/loadProjects',
  async (_, { rejectWithValue }) => {
    try {
      return await fetchProjects();
    } catch (err) {
      return rejectWithValue(err.message || 'Failed to load projects');
    }
  }
);

export const addProject = createAsyncThunk(
  'projects/addProject',
  async (payload, { rejectWithValue }) => {
    try {
      return await createProject(payload);
    } catch (err) {
      return rejectWithValue(err.message || 'Failed to create project');
    }
  }
);

const projectsSlice = createSlice({
  name: 'projects',
  initialState: {
    items: [],
    selectedProjectId: null,
    status: 'idle',
    refreshing: false,
    error: null,
    createStatus: 'idle',
    createError: null,
    lastFetchedAt: null
  },
  reducers: {
    selectProject(state, action) {
      state.selectedProjectId = action.payload;
    },
    resetCreateState(state) {
      state.createStatus = 'idle';
      state.createError = null;
    }
  },
  extraReducers: (builder) => {
    builder
      .addCase(loadProjects.pending, (state) => {
        if (state.items.length > 0) state.refreshing = true;
        else state.status = 'loading';
        state.error = null;
      })
      .addCase(loadProjects.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.refreshing = false;
        state.items = action.payload.projects || [];
        state.lastFetchedAt = new Date().toISOString();
        if (!state.selectedProjectId && state.items.length > 0) {
          state.selectedProjectId = state.items[0].projectId;
        }
      })
      .addCase(loadProjects.rejected, (state, action) => {
        state.status = state.items.length > 0 ? 'succeeded' : 'failed';
        state.refreshing = false;
        state.error = action.payload || 'Failed to load projects';
      })
      .addCase(addProject.pending, (state) => {
        state.createStatus = 'loading';
        state.createError = null;
      })
      .addCase(addProject.fulfilled, (state, action) => {
        state.createStatus = 'succeeded';
        state.items.unshift(action.payload);
        state.selectedProjectId = action.payload.projectId;
      })
      .addCase(addProject.rejected, (state, action) => {
        state.createStatus = 'failed';
        state.createError = action.payload || 'Failed to create project';
      });
  }
});

export const { selectProject, resetCreateState } = projectsSlice.actions;
export default projectsSlice.reducer;
