import {tokenVault} from '../security/tokenVault';
import {refreshAccessToken} from './api';

export type NativeMultipartFile = {
	name: string;
	type: string;
	uri: string;
};

export function appendNativeFile(formData: FormData, fieldName: string, file: NativeMultipartFile) {
	formData.append(fieldName, file as unknown as Blob);
}

export function sendNativeMultipart(
	url: string,
	formData: FormData,
	headers: Record<string, string>,
): Promise<{body: string; status: number}> {
	return new Promise((resolve, reject) => {
		const request = new XMLHttpRequest();
		request.open('POST', url);
		request.timeout = 90_000;
		Object.entries(headers).forEach(([name, value]) => request.setRequestHeader(name, value));
		request.onload = () => resolve({body: request.responseText || '', status: request.status});
		request.onerror = () => reject(new Error('Unable to upload the document. Check the connection and try again.'));
		request.ontimeout = () => reject(new Error('The document upload timed out. Please try again.'));
		request.send(formData);
	});
}

export async function sendAuthenticatedNativeMultipart(
	url: string,
	formData: FormData,
	token: string,
	headers: Record<string, string> = {},
) {
	let accessToken = (await tokenVault.load())?.accessToken || token;
	let response = await sendNativeMultipart(url, formData, {
		...headers,
		Authorization: `Bearer ${accessToken}`,
	});
	if (response.status === 401) {
		accessToken = await refreshAccessToken();
		response = await sendNativeMultipart(url, formData, {
			...headers,
			Authorization: `Bearer ${accessToken}`,
		});
	}
	return response;
}
