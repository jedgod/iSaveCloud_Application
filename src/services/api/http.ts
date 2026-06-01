const API_PORT = Number(process.env.PORT || 3800);

function baseUrl(): string {
  return `http://localhost:${API_PORT}`;
}

async function request<T>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  token?: string,
): Promise<T> {
  const response = await fetch(`${baseUrl()}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? {Authorization: `Bearer ${token}`} : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const payload = (await response.json()) as T | {error?: string};

  if (!response.ok) {
    const message =
      typeof payload === 'object' && payload && 'error' in payload && payload.error
        ? payload.error
        : `Request failed: ${response.status}`;
    throw new Error(message);
  }

  return payload as T;
}

export const http = {
  get<T>(path: string, token?: string) {
    return request<T>('GET', path, undefined, token);
  },
  post<T>(path: string, body?: unknown, token?: string) {
    return request<T>('POST', path, body, token);
  },
  put<T>(path: string, body?: unknown, token?: string) {
    return request<T>('PUT', path, body, token);
  },
  patch<T>(path: string, body?: unknown, token?: string) {
    return request<T>('PATCH', path, body, token);
  },
  delete<T>(path: string, token?: string) {
    return request<T>('DELETE', path, undefined, token);
  },
};
