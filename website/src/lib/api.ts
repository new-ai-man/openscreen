/**
 * Client for the payment / license worker. Same-origin `/api/...` routes: the
 * worker is expected to be routed on this domain. Until it is deployed the
 * endpoints 404 and callers show a "not connected yet" message.
 */

export class ApiError extends Error {
	readonly code: string;

	constructor(code: string) {
		super(code);
		this.code = code;
	}
}

/** Thrown when the API worker is not deployed / not reachable on this host. */
export class ApiUnavailableError extends ApiError {
	constructor() {
		super("unavailable");
	}
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
	let response: Response;
	try {
		response = await fetch(path, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
	} catch {
		throw new ApiUnavailableError();
	}
	if (response.status === 404 || response.status === 405 || response.status === 501) {
		throw new ApiUnavailableError();
	}
	const data = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
	if (!response.ok || data === null) {
		throw new ApiError(typeof data?.error === "string" ? data.error : "request_failed");
	}
	return data;
}

export interface CheckoutResponse {
	checkoutUrl: string;
}

export function createCheckout(planId: string, locale: string): Promise<CheckoutResponse> {
	return postJson<CheckoutResponse>("/api/checkout", { planId, locale });
}

export interface LicenseResponse {
	licenseKey: string;
}

export function redeemCode(code: string, email: string): Promise<LicenseResponse> {
	return postJson<LicenseResponse>("/api/redeem", { code, email });
}

export function lookupLicense(email: string): Promise<LicenseResponse> {
	return postJson<LicenseResponse>("/api/license/lookup", { email });
}
