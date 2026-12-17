import { configureStore } from '@reduxjs/toolkit';
import healthReducer from '../features/health/healthSlice.js';
import projectsReducer from '../features/projects/projectsSlice.js';
import logsReducer from '../features/logs/logsSlice.js';
import incidentsReducer from '../features/incidents/incidentsSlice.js';
import investigationsReducer from '../features/investigations/investigationsSlice.js';
import agentsReducer from '../features/agents/agentsSlice.js';

export function createAppStore(preloadedState) {
  return configureStore({
    reducer: {
      health: healthReducer,
      projects: projectsReducer,
      logs: logsReducer,
      incidents: incidentsReducer,
      investigations: investigationsReducer,
      agents: agentsReducer
    },
    preloadedState
  });
}

export const store = createAppStore();
