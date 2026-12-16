export type AdminDataState<T> = {
  path: string;
  data: T | null;
  error: string | null;
  loading: boolean;
};

export type AdminDataView<T> = {
  data: T | null;
  error: string | null;
  loading: boolean;
};

export type AdminDataSetAction<T> =
  | T
  | null
  | ((current: T | null) => T | null);

export function createAdminDataState<T>(path: string): AdminDataState<T> {
  return { path, data: null, error: null, loading: true };
}

/**
 * Starting a load for another path clears the previous data immediately;
 * reloading the same path keeps current data visible until the response arrives.
 */
export function beginAdminLoad<T>(
  state: AdminDataState<T>,
  path: string,
): AdminDataState<T> {
  return {
    path,
    data: state.path === path ? state.data : null,
    error: null,
    loading: true,
  };
}

export function finishAdminLoad<T>(
  state: AdminDataState<T>,
  path: string,
  data: T,
): AdminDataState<T> {
  void state;
  return { path, data, error: null, loading: false };
}

export function failAdminLoad<T>(
  state: AdminDataState<T>,
  path: string,
  error: string,
): AdminDataState<T> {
  return {
    path,
    data: state.path === path ? state.data : null,
    error,
    loading: false,
  };
}

export function applyAdminDataSet<T>(
  state: AdminDataState<T>,
  path: string,
  action: AdminDataSetAction<T>,
): AdminDataState<T> {
  if (state.path !== path) {
    return state;
  }
  const nextData =
    typeof action === "function"
      ? (action as (current: T | null) => T | null)(state.data)
      : action;
  return { ...state, data: nextData };
}

export function selectAdminDataView<T>(
  state: AdminDataState<T>,
  path: string,
): AdminDataView<T> {
  if (state.path !== path) {
    return { data: null, error: null, loading: true };
  }
  return { data: state.data, error: state.error, loading: state.loading };
}
