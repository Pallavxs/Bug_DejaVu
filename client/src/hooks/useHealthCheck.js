import { useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { loadSystemHealth } from '../features/health/healthSlice.js';

export function useHealthCheck() {
  const dispatch = useDispatch();
  const health = useSelector((state) => state.health);

  useEffect(() => {
    if (health.status === 'idle') {
      dispatch(loadSystemHealth());
    }
  }, [dispatch, health.status]);

  return {
    ...health,
    refresh: () => dispatch(loadSystemHealth())
  };
}
