import Link from "@docusaurus/Link";
import Translate, { translate } from "@docusaurus/Translate";
import useDocusaurusContext from "@docusaurus/useDocusaurusContext";
import Heading from "@theme/Heading";
import Layout from "@theme/Layout";
import { useState } from "react";

import { createCheckout } from "../../lib/api";
import { displayPrice, lifetimePlan } from "../../lib/pricing";
import styles from "../flow.module.css";

export default function BuyPage() {
	const { i18n } = useDocusaurusContext();
	const price = displayPrice(i18n.currentLocale);
	const devices = lifetimePlan.devices;
	const [loading, setLoading] = useState(false);
	const [failed, setFailed] = useState(false);
	const title = translate({ id: "buy.meta.title", message: "Buy OpenScreen" });
	const description = translate({
		id: "buy.subtitle",
		message: "Secure checkout is handled by Waffo. Your license key is issued right after payment.",
	});

	const onCheckout = async () => {
		setLoading(true);
		setFailed(false);
		try {
			const { checkoutUrl } = await createCheckout(lifetimePlan.id, i18n.currentLocale);
			window.location.assign(checkoutUrl);
		} catch {
			setLoading(false);
			setFailed(true);
		}
	};

	return (
		<Layout title={title} description={description}>
			<main className={styles.page}>
				<div className={`${styles.inner} ${styles.narrow}`}>
					<header className={styles.head}>
						<span className={styles.kicker}>OpenScreen</span>
						<Heading as="h1" className={styles.title}>
							<Translate id="buy.title">Buy OpenScreen</Translate>
						</Heading>
						<p className={styles.subtitle}>
							<Translate id="buy.subtitle">
								Secure checkout is handled by Waffo. Your license key is issued right after payment.
							</Translate>
						</p>
					</header>

					<div className={styles.card}>
						<div className={styles.summary}>
							<div className={styles.summaryInfo}>
								<span className={styles.summaryName}>
									<Translate id="buy.plan.name">Lifetime license</Translate>
								</span>
								<span className={styles.devices}>
									<Translate id="buy.plan.devices" values={{ devices }}>
										{"Activates {devices} devices · macOS and Windows"}
									</Translate>
								</span>
							</div>
							<span className={styles.summaryPrice}>{price}</span>
						</div>

						{failed ? (
							<p className={styles.alertError} role="alert">
								<Translate id="buy.backendUnavailable">
									The payment backend is not connected yet. It will work once the API worker is
									deployed.
								</Translate>
							</p>
						) : null}

						<button
							type="button"
							className={styles.primaryButton}
							onClick={onCheckout}
							disabled={loading}
						>
							{loading ? (
								<Translate id="buy.checking">Opening checkout…</Translate>
							) : (
								<Translate id="buy.checkout">Continue to checkout</Translate>
							)}
						</button>

						<Link className={styles.backLink} to="/pricing/">
							<Translate id="buy.backToPricing">Back to pricing</Translate>
						</Link>
					</div>
				</div>
			</main>
		</Layout>
	);
}
