import Constants from 'expo-constants';
import * as Device from 'expo-device';
import {Platform} from 'react-native';
import type {ZodType} from 'zod';
import {env} from '../config/env';
import {tokenVault} from '../security/tokenVault';
import {isSignedAgentPath, signDeviceRequest} from '../security/deviceKey';
import {absorbSessionResponse, canRefresh, csrf, isCookieSessionMode, refreshBody, sessionFromRefresh, sessionRequestInit} from '../security/webSessionMode';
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

const cookieMode = isCookieSessionMode(Platform.OS, typeof window !== 'undefined');

async function refreshSession() {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    const current = await tokenVault.load();
    if (!canRefresh(cookieMode, current)) throw new ApiError('Your session expired. Please sign in again.', 401);
    const init = sessionRequestInit(cookieMode);
    const response = await fetch(`${getApiBase()}/auth/refresh`, {
      method: 'POST',
      credentials: init.credentials,
      headers: {Accept: 'application/json', 'Content-Type': 'application/json', ...init.headers},
      body: JSON.stringify(refreshBody(cookieMode, current)),
    });
    if (!response.ok) { csrf.clear(); await tokenVault.clear(); throw new ApiError('Your session expired. Please sign in again.', 401); }
    const next = await response.json() as Record<string, unknown>;
    const session = sessionFromRefresh(cookieMode, current, next);
    if (!session) { csrf.clear(); await tokenVault.clear(); throw new ApiError('Invalid refresh response.', 502); }
    absorbSessionResponse(cookieMode, next);
    await tokenVault.save(session);
    return session;
  })().finally(() => { refreshPromise = null; });
  return refreshPromise;
}

/** Browser reload: the in-memory session is gone but the HttpOnly cookie may still be valid. Returns null if there is no session. */
export async function restoreCookieSession() {
  if (!cookieMode) return null;
  try {
    return await refreshSession();
  } catch {
    return null;
  }
}

export async function refreshAccessToken() {
  const session = await refreshSession();
  if (!session?.accessToken) throw new ApiError('Your session expired. Please sign in again.', 401);
  return session.accessToken;
}

function developmentBase(): string {
  const expo = Constants as unknown as {expoConfig?: {hostUri?: string}};
  const host = expo.expoConfig?.hostUri?.split(':')[0]?.trim();
  // A LAN dev-client URL carries the computer's reachable Wi-Fi address.
  // Keep loopback as a USB-reverse fallback when Metro itself is localhost.
  if (host && host !== 'localhost' && host !== '127.0.0.1') {
    return `http://${host}:${env.apiPort}/api`;
  }
  if (Platform.OS === 'android' && Device.isDevice) return `http://127.0.0.1:${env.apiPort}/api`;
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
    const sessionInit = sessionRequestInit(cookieMode);
    const method = options.method || (options.body == null ? 'GET' : 'POST');
    const bodyText = options.body == null ? undefined : JSON.stringify(options.body);
    // Device-agent calls from an enrolled phone are signed with its hardware key, over the exact bytes and request target sent.
    const signedHeaders = async (): Promise<Record<string, string>> => {
      if (!isSignedAgentPath(normalizedPath)) return {};
      return (await signDeviceRequest({method, target: `${getApiBase().replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]+/i, '')}${normalizedPath}`, body: bodyText})) ?? {};
    };
    const run = async () => fetch(`${getApiBase()}${normalizedPath}`, {
      method,
      signal: controller.signal,
      credentials: sessionInit.credentials,
      headers: {
        ...sessionInit.headers,
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...((stored?.accessToken || options.token) ? {Authorization: `Bearer ${stored?.accessToken || options.token}`} : {}),
        ...(options.idempotencyKey ? {'Idempotency-Key': options.idempotencyKey} : {}),
        ...(options.extraHeaders ?? {}),
        ...(await signedHeaders()),
      },
      body: bodyText,
    });
    let response = await run();
    const isCredentialRequest=/^\/auth\/(login|register|forgot|reset)/.test(normalizedPath);
    if(response.status===401&&!isCredentialRequest&&options.retryAfterRefresh!==false&&canRefresh(cookieMode,stored)&&(cookieMode?Boolean(stored?.accessToken):true)){stored=await refreshSession();response=await run();}
    const data: unknown = response.status === 204 ? undefined : await response.json().catch(() => undefined);
    absorbSessionResponse(cookieMode, data);
    if (!response.ok) {
      // Response bodies may contain identifiers, location, ownership, or account data; keep development diagnostics metadata-only.
      if (__DEV__) console.warn(`[api] ${options.method || 'GET'} ${normalizedPath} returned ${response.status}`);
      const code = data && typeof data === 'object' && typeof (data as {code?: unknown}).code === 'string' ? (data as {code: string}).code : undefined;
      throw new ApiError(isCredentialRequest&&response.status===401?'Wrong email or password.':publicErrorMessage(response.status), response.status, code);
    }
    return options.schema ? options.schema.parse(data) : data as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error instanceof Error && error.name === 'AbortError') throw new ApiError('The request timed out.', 408);
    if (error instanceof Error && error.name === 'ZodError') throw new ApiError('Invalid server response.', 502);
    if (__DEV__) console.error(`[api] request failed for ${normalizedPath}`, error instanceof Error ? error.message : 'unknown error');
    throw new ApiError('A network error occurred.', 0);
  } finally {
    clearTimeout(timeout);
  }
}
