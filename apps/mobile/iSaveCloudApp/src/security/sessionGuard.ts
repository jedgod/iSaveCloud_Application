export class SessionGuard {
	private externalActivity = false;
	private lastActivityAt = Date.now();

	constructor(private readonly idleMs = 300_000) {}

	beginExternalActivity() {
		this.externalActivity = true;
	}

	endExternalActivity() {
		this.externalActivity = false;
		this.reset();
	}

	markActivity() {
		this.lastActivityAt = Date.now();
	}

	isLocked(now = Date.now()) {
		return !this.externalActivity && now - this.lastActivityAt >= this.idleMs;
	}

	reset() {
		this.lastActivityAt = Date.now();
	}
}

export const sessionGuard = new SessionGuard();
