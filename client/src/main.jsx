import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { store } from './store/index.js';
import { configureApiAuth } from './services/apiClient.js';
import { cognitoAuthService } from './services/cognitoAuth.service.js';
import { sessionExpired } from './features/auth/authSlice.js';
import App from './App.jsx';
import './index.css';

configureApiAuth({
  getAccessToken: () => cognitoAuthService.getAccessToken(),
  refreshSession: () => cognitoAuthService.refreshSession(),
  onSessionExpired: () => {
    cognitoAuthService.logout();
    store.dispatch(sessionExpired());
  }
});

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Provider store={store}>
      <App />
    </Provider>
  </StrictMode>
);
