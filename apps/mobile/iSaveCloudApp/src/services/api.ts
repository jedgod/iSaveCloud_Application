import Constants from 'expo-constants';
import * as Device from 'expo-device';
import {Platform} from 'react-native';
import type {ZodType} from 'zod';
import {env} from '../config/env';
import {tokenVault} from '../security/tokenVault';
import {ApiError, publicErrorMessage} from './api-errors';

type RequestOptions<T = unknown> = {
  extraHeaders?: Record<string, string>;
  body?: unknown;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  token?: string;
  schema?: ZodType<T>;
  idempotencyKey?: string;
  retryAfterRefresh?: boolean;
};

let refreshPromise: Promise<Awaited<ReturnType<typeof tokenVault.load>>> | null = null;
let loggedApiBase = false;

async function refreshSession() {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    const current = await tokenVault.load();
    if (!current?.refreshToken || !current.sessionId) throw new ApiError('Your session expired. Please sign in again.', 401);
    const response = await fetch(`${getApiBase()}/auth/refresh`, {method:'POST',headers:{Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify({sessionId:current.sessionId,refreshToken:current.refreshToken})});
    if (!response.ok) { await tokenVault.clear(); throw new ApiError('Your session expired. Please sign in again.', 401); }
    const next = await response.json() as Record<string, unknown>;
    const accessToken = String(next.accessToken || next.token || '');
    const refreshToken = String(next.refreshToken || '');
    if (!accessToken || !refreshToken) { await tokenVault.clear(); throw new ApiError('Invalid refresh response.', 502); }
    const session = {...current,token:accessToken,accessToken,refreshToken,sessionId:String(next.sessionId||current.sessionId),accessTokenExpiresAt:next.accessTokenExpiresAt?String(next.accessTokenExpiresAt):undefined,refreshTokenExpiresAt:next.refreshTokenExpiresAt?String(next.refreshTokenExpiresAt):undefined};
    await tokenVault.save(session);
    return session;
  })().finally(() => { refreshPromise = null; });
  return refreshPromise;
}

export async function refreshAccessToken() {
  const session = await refreshSession();
  if (!session?.accessToken) throw new ApiError('Your session expired. Please sign in again.', 401);
  return session.accessToken;
}

function developmentBase(): string {
  // A physical Android development build uses adb reverse for both Metro and
  // the API. Expo's hostUri may contain the PC's LAN IP, which is often
  // blocked by Windows Firewall even while the USB tunnel is available.
  if (Platform.OS === 'android' && Device.isDevice) {
    return `http://127.0.0.1:${env.apiPort}/api`;
  }

  const expo = Constants as unknown as {expoConfig?: {hostUri?: string}};
  const host = expo.expoConfig?.hostUri?.split(':')[0]?.trim();
  if (host) return `http://${host}:${env.apiPort}/api`;
  return Platform.OS === 'android'
    ? `http://10.0.2.2:${env.apiPort}/api`
    : `http://127.0.0.1:${env.apiPort}/api`;
}

export function getApiBase(): string {
  const base = (env.apiBaseUrl || developmentBase()).replace(/\/$/, '');
  if (__DEV__ && !loggedApiBase) {
    loggedApiBase = true;
    console.info(`[api] using ${base}`);
  }
  return base;
}

/** @deprecated Use getApiBase. Kept for compatibility with diagnostics. */
export function getApiBases(): string[] {
  return [getApiBase()];
}

export async function apiRequest<T>(path: string, options: RequestOptions<T> = {}): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), env.requestTimeoutMs);
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  try {
    let stored = await tokenVault.load();
    const run = () => fetch(`${getApiBase()}${normalizedPath}`, {
      method: options.method || (options.body == null ? 'GET' : 'POST'),
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...((stored?.accessToken || options.token) ? {Authorization: `Bearer ${stored?.accessToken || options.token}`} : {}),
        ...(options.idempotencyKey ? {'Idempotency-Key': options.idempotencyKey} : {}),
        ...(options.extraHeaders ?? {}),
      },
      body: options.body == null ? undefined : JSON.stringify(options.body),
    });
    let response = await run();
    if(response.status===401&&options.retryAfterRefresh!==false&&stored?.refreshToken){stored=await refreshSession();response=await run();}
    const data: unknown = response.status === 204 ? undefined : await response.json().catch(() => undefined);
    if (!response.ok) {
      if (__DEV__) console.warn(`[api] ${options.method || 'GET'} ${normalizedPath} returned ${response.status}`, data);
      const code = data && typeof data === 'object' && typeof (data as {code?: unknown}).code === 'string' ? (data as {code: string}).code : undefined;
      throw new ApiError(publicErrorMessage(response.status), response.status, code);
    }
    return options.schema ? options.schema.parse(data) : data as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error instanceof Error && error.name === 'AbortError') throw new ApiError('The request timed out.', 408);
    if (error instanceof Error && error.name === 'ZodError') throw new ApiError('Invalid server response.', 502);
    if (__DEV__) console.error(`[api] ${getApiBase()}${normalizedPath}`, error);
    throw new ApiError('A network error occurred.', 0);
  } finally {
    clearTimeout(timeout);
  }
}
