import {loadSessionFromStorage} from '../../sessionStorage';

export type StartupState = {
  hasSession: boolean;
};

export async function startup(): Promise<StartupState> {
  const session = await loadSessionFromStorage();
  return {
    hasSession: Boolean(session?.token),
  };
}
