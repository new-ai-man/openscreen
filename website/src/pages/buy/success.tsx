import Link from "@docusaurus/Link";
import Translate, { translate } from "@docusaurus/Translate";
import Heading from "@theme/Heading";
import Layout from "@theme/Layout";
import { type FormEvent, useState } from "react";

import { ApiUnavailableError, lookupLicense } from "../../lib/api";
import styles from "../flow.module.css";

type LookupError = "required" | "unavailable" | "notFound";

export default function BuySuccessPage() {
	const [email, setEmail] = useState("");
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<LookupError | null>(null);
	const [licenseKey, setLicenseKey] = useState<string | null>(null);
	const title = translate({ id: "buy.success.meta.title", message: "Payment complete" });
	const description = translate({
		id: "buy.success.body",
		message: "Enter the email you used at checkout to retrieve your license key.",
	});

	const onSubmit = async (event: FormEvent) => {
		event.preventDefault();
		if (!email.trim()) {
			setError("required");
			return;
		}
		setLoading(true);
		setError(null);
		try {
			const data = await lookupLicense(email.trim());
			setLicenseKey(data.licenseKey);
		} catch (err) {
			setError(err instanceof ApiUnavailableError ? "unavailable" : "notFound");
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
							<Translate id="buy.success.title">Payment complete</Translate>
						</Heading>
						<p className={styles.subtitle}>
							<Translate id="buy.success.body">
								Enter the email you used at checkout to retrieve your license key.
							</Translate>
						</p>
					</header>

					<div className={styles.card}>
						{licenseKey ? (
							<div className={styles.licenseBox}>
								<span className={styles.licenseLabel}>
									<Translate id="buy.licenseLabel">Your license key</Translate>
								</span>
								<code className={styles.licenseKey}>{licenseKey}</code>
							</div>
						) : (
							<form className={styles.form} onSubmit={onSubmit}>
								<div className={styles.field}>
									<label className={styles.fieldLabel} htmlFor="buy-success-email">
										<Translate id="buy.email.label">Email</Translate>
									</label>
									<input
										id="buy-success-email"
										className={styles.input}
										type="email"
										autoComplete="email"
										placeholder="you@example.com"
										value={email}
										onChange={(event) => setEmail(event.target.value)}
									/>
								</div>
								{error === "required" ? (
									<p className={styles.alertError} role="alert">
										<Translate id="buy.emailRequired">Enter the email used at checkout.</Translate>
									</p>
								) : null}
								{error === "unavailable" ? (
									<p className={styles.alertError} role="alert">
										<Translate id="buy.backendUnavailable">
											The payment backend is not connected yet. It will work once the API worker is
											deployed.
										</Translate>
									</p>
								) : null}
								{error === "notFound" ? (
									<p className={styles.alertError} role="alert">
										<Translate id="buy.lookupFailed">
											No license found for that email yet. If you just paid, wait a moment and try
											again.
										</Translate>
									</p>
								) : null}
								<button type="submit" className={styles.primaryButton} disabled={loading}>
									{loading ? (
										<Translate id="buy.lookingUp">Looking up…</Translate>
									) : (
										<Translate id="buy.lookup">Get my license key</Translate>
									)}
								</button>
							</form>
						)}

						<Link className={styles.backLink} to="/">
							<Translate id="buy.backHome">Back to home</Translate>
						</Link>
					</div>
				</div>
			</main>
		</Layout>
	);
}
