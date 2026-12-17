import Link from "@docusaurus/Link";
import Translate, { translate } from "@docusaurus/Translate";
import Heading from "@theme/Heading";
import Layout from "@theme/Layout";
import { type FormEvent, useState } from "react";

import { ApiError, ApiUnavailableError, redeemCode } from "../lib/api";
import styles from "./flow.module.css";

type RedeemError = "missing" | "unavailable" | "invalid" | "used" | "failed";

export default function RedeemPage() {
	const [code, setCode] = useState("");
	const [email, setEmail] = useState("");
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<RedeemError | null>(null);
	const [licenseKey, setLicenseKey] = useState<string | null>(null);
	const title = translate({ id: "redeem.meta.title", message: "Redeem a code" });
	const description = translate({
		id: "redeem.subtitle",
		message: "Enter your redemption code and email to receive a license bound to that address.",
	});

	const onSubmit = async (event: FormEvent) => {
		event.preventDefault();
		if (!code.trim() || !email.trim()) {
			setError("missing");
			return;
		}
		setLoading(true);
		setError(null);
		try {
			const data = await redeemCode(code.trim(), email.trim());
			setLicenseKey(data.licenseKey);
		} catch (err) {
			if (err instanceof ApiUnavailableError) setError("unavailable");
			else if (err instanceof ApiError && err.code === "used") setError("used");
			else if (err instanceof ApiError && err.code === "invalid") setError("invalid");
			else setError("failed");
		} finally {
			setLoading(false);
		}
	};

	return (
		<Layout title={title} description={description}>
			<main className={styles.page}>
				<div className={`${styles.inner} ${styles.narrow}`}>
					<header className={styles.head}>
						<span className={styles.kicker}>OpenScreen</span>
						<Heading as="h1" className={styles.title}>
							<Translate id="redeem.title">Redeem a code</Translate>
						</Heading>
						<p className={styles.subtitle}>
							<Translate id="redeem.subtitle">
								Enter your redemption code and email to receive a license bound to that address.
							</Translate>
						</p>
					</header>

					<div className={styles.card}>
						{licenseKey ? (
							<>
								<p className={styles.alertSuccess} role="status">
									<Translate id="redeem.successTitle">Code redeemed</Translate>.{" "}
									<Translate id="redeem.successBody">
										Your license is now bound to this email. Keep the key below safe.
									</Translate>
								</p>
								<div className={styles.licenseBox}>
									<span className={styles.licenseLabel}>
										<Translate id="buy.licenseLabel">Your license key</Translate>
									</span>
									<code className={styles.licenseKey}>{licenseKey}</code>
								</div>
							</>
						) : (
							<form className={styles.form} onSubmit={onSubmit}>
								<div className={styles.field}>
									<label className={styles.fieldLabel} htmlFor="redeem-code">
										<Translate id="redeem.codeLabel">Redemption code</Translate>
									</label>
									<input
										id="redeem-code"
										className={styles.input}
										type="text"
										autoComplete="off"
										spellCheck={false}
										placeholder="XXXX-XXXX-XXXX-XXXX"
										value={code}
										onChange={(event) => setCode(event.target.value)}
									/>
								</div>
								<div className={styles.field}>
									<label className={styles.fieldLabel} htmlFor="redeem-email">
										<Translate id="buy.email.label">Email</Translate>
									</label>
									<input
										id="redeem-email"
										className={styles.input}
										type="email"
										autoComplete="email"
										placeholder="you@example.com"
										value={email}
										onChange={(event) => setEmail(event.target.value)}
									/>
								</div>
								{error === "missing" ? (
									<p className={styles.alertError} role="alert">
										<Translate id="redeem.error.missing">
											Enter both the code and your email.
										</Translate>
									</p>
								) : null}
								{error === "unavailable" ? (
									<p className={styles.alertError} role="alert">
										<Translate id="redeem.error.backend">
											The redemption service is not connected yet.
										</Translate>
									</p>
								) : null}
								{error === "invalid" || error === "failed" ? (
									<p className={styles.alertError} role="alert">
										<Translate id="redeem.error.invalid">
											That code is not valid. Check it and try again.
										</Translate>
									</p>
								) : null}
								{error === "used" ? (
									<p className={styles.alertError} role="alert">
										<Translate id="redeem.error.used">
											That code has already been redeemed.
										</Translate>
									</p>
								) : null}
								<button type="submit" className={styles.primaryButton} disabled={loading}>
									{loading ? (
										<Translate id="redeem.submitting">Redeeming…</Translate>
									) : (
										<Translate id="redeem.submit">Redeem</Translate>
									)}
								</button>
								<p className={styles.hint}>
									<Translate id="redeem.note">Each code can be redeemed once.</Translate>
								</p>
							</form>
						)}

						<Link className={styles.backLink} to="/pricing/">
							<Translate id="buy.backToPricing">Back to pricing</Translate>
						</Link>
					</div>
				</div>
			</main>
		</Layout>
	);
}
