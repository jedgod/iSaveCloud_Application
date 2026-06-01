const DEFAULT_API_BASE_URL = '';

export function getApiBaseUrl(): string {
	const value = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
	return value && value.length > 0 ? value : DEFAULT_API_BASE_URL;
}

async function wait(ms: number): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, ms));
}

async function parseErrorMessage(response: Response): Promise<string> {
	const text = await response.text();
	if (!text) {
		return '';
	}

	try {
		const json = JSON.parse(text) as {error?: string; message?: string};
		return json.error || json.message || text;
	} catch {
		return text;
	}
}

async function doPost(url: string, payload: unknown): Promise<Response> {
	return fetch(url, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
		},
		body: JSON.stringify(payload),
	});
}

export async function postJson<TResponse>(path: string, payload: unknown): Promise<TResponse> {
	const baseUrl = getApiBaseUrl();
	const url = `${baseUrl}${path}`;

	let response: Response;
	try {
		response = await doPost(url, payload);
	} catch {
		throw new Error(
			'Cannot reach authentication service. Ensure the web server is running at http://localhost:3800.',
		);
	}

	const text = await response.text();
	const json = (() => {
		if (!text) return {} as TResponse | {error?: string; message?: string};
		try {
			return JSON.parse(text) as TResponse | {error?: string; message?: string};
		} catch {
			return {} as TResponse | {error?: string; message?: string};
		}
	})();

	if (!response.ok) {
		const errorMessage =
			(json as {error?: string; message?: string}).error ||
			(json as {error?: string; message?: string}).message ||
			(text.trim() || '') ||
			(response.status >= 500
				? 'Cannot reach authentication service. Ensure the web server is running on port 3800.'
				: 'Request failed');
		throw new Error(errorMessage);
	}

	return json as TResponse;
}

