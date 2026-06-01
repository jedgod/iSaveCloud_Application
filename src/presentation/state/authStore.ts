type AuthState = {
  token: string;
  userName: string;
};

type AuthStore = {
  getState: () => AuthState;
  setAuth: (token: string, userName: string) => void;
  clear: () => void;
};

const state: AuthState = {
  token: '',
  userName: '',
};

export const authStore: AuthStore = {
  getState: () => ({...state}),
  setAuth: (token: string, userName: string) => {
    state.token = token;
    state.userName = userName;
  },
  clear: () => {
    state.token = '';
    state.userName = '';
  },
};
