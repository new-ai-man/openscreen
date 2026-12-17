import Link from "@docusaurus/Link";
import Translate, { translate } from "@docusaurus/Translate";
import useDocusaurusContext from "@docusaurus/useDocusaurusContext";
import Heading from "@theme/Heading";
import Layout from "@theme/Layout";
import { Check, ChevronDown } from "lucide-react";

import { displayPrice, lifetimePlan } from "../lib/pricing";
import styles from "./flow.module.css";

export default function PricingPage() {
	const { i18n } = useDocusaurusContext();
	const price = displayPrice(i18n.currentLocale);
	const devices = lifetimePlan.devices;
	const title = translate({
		id: "pricing.meta.title",
		message: "Pricing — pay once, own it",
	});
	const description = translate(
		{
			id: "pricing.meta.description",
			message:
				"One-time purchase that activates {devices} devices. No subscription and no per-export fees.",
		},
		{ devices },
	);

	return (
		<Layout title={title} description={description}>
			<main className={styles.page}>
				<div className={styles.inner}>
					<header className={styles.head}>
						<span className={styles.kicker}>
							<Translate id="pricing.kicker">Pricing</Translate>
						</span>
						<Heading as="h1" className={styles.title}>
							<Translate id="pricing.title">Pay once. Own it.</Translate>
						</Heading>
						<p className={styles.subtitle}>
							<Translate id="pricing.subtitle">
								No subscription and no per-export fees. Download the app, try it out, activate when
								ready.
							</Translate>
						</p>
					</header>

					<div className={styles.card}>
						<div className={styles.planHead}>
							<span className={styles.planName}>
								<Translate id="pricing.plan.name">Lifetime license</Translate>
							</span>
							<div className={styles.priceRow}>
								<span className={styles.price}>{price}</span>
								<span className={styles.oneTime}>
									<Translate id="pricing.plan.oneTime">one-time</Translate>
								</span>
							</div>
							<p className={styles.devices}>
								<Translate id="pricing.plan.devices" values={{ devices }}>
									{"Activates {devices} devices · macOS and Windows"}
								</Translate>
							</p>
						</div>

						<ul className={styles.features}>
							<li>
								<Check size={17} aria-hidden="true" />
								<span>
									<Translate id="pricing.plan.feature.1">
										Full recording, editing and export features
									</Translate>
								</span>
							</li>
							<li>
								<Check size={17} aria-hidden="true" />
								<span>
									<Translate id="pricing.plan.feature.2">
										Automatic zooms, cursor smoothing and styled backgrounds
									</Translate>
								</span>
							</li>
							<li>
								<Check size={17} aria-hidden="true" />
								<span>
									<Translate id="pricing.plan.feature.3">
										AI editing through your own agent (MCP / CLI)
									</Translate>
								</span>
							</li>
							<li>
								<Check size={17} aria-hidden="true" />
								<span>
									<Translate id="pricing.plan.feature.4" values={{ devices }}>
										{"Activates {devices} devices — macOS and Windows"}
									</Translate>
								</span>
							</li>
							<li>
								<Check size={17} aria-hidden="true" />
								<span>
									<Translate id="pricing.plan.feature.5">No watermark and no time limits</Translate>
								</span>
							</li>
							<li>
								<Check size={17} aria-hidden="true" />
								<span>
									<Translate id="pricing.plan.feature.6">Free updates</Translate>
								</span>
							</li>
						</ul>

						<div className={styles.actions}>
							<Link className={styles.primaryButton} to="/buy/">
								<Translate id="pricing.cta">Buy license</Translate>
							</Link>
							<p className={styles.hint}>
								<Translate id="pricing.note">Already have a redemption code?</Translate>{" "}
								<Link className={styles.textLink} to="/redeem/">
									<Translate id="pricing.redeemLink">Redeem it here</Translate>
								</Link>
							</p>
							<p className={styles.hint}>
								<Translate id="pricing.freeTrial">Download and try it before you buy.</Translate>
							</p>
						</div>
					</div>

					<section className={styles.faq} aria-labelledby="pricing-faq-title">
						<div className={styles.faqHead}>
							<span className={styles.kicker}>
								<Translate id="pricing.faq.kicker">FAQ</Translate>
							</span>
							<Heading as="h2" id="pricing-faq-title" className={styles.faqTitle}>
								<Translate id="pricing.faq.title">Questions</Translate>
							</Heading>
						</div>
						<div className={styles.faqList}>
							<details className={styles.faqItem}>
								<summary className={styles.faqQuestion}>
									<span>
										<Translate id="pricing.faq.q.1">What does the license include?</Translate>
									</span>
									<ChevronDown size={18} className={styles.faqChevron} aria-hidden="true" />
								</summary>
								<p className={styles.faqAnswer}>
									<Translate id="pricing.faq.a.1" values={{ devices }}>
										{
											"A one-time purchase activates the full app on up to {devices} devices. There are no subscriptions and no per-export fees."
										}
									</Translate>
								</p>
							</details>
							<details className={styles.faqItem}>
								<summary className={styles.faqQuestion}>
									<span>
										<Translate id="pricing.faq.q.2">Which platforms are supported?</Translate>
									</span>
									<ChevronDown size={18} className={styles.faqChevron} aria-hidden="true" />
								</summary>
								<p className={styles.faqAnswer}>
									<Translate id="pricing.faq.a.2">
										macOS, Windows and Linux builds are available. The license works across macOS
										and Windows.
									</Translate>
								</p>
							</details>
							<details className={styles.faqItem}>
								<summary className={styles.faqQuestion}>
									<span>
										<Translate id="pricing.faq.q.3">How do I receive my license key?</Translate>
									</span>
									<ChevronDown size={18} className={styles.faqChevron} aria-hidden="true" />
								</summary>
								<p className={styles.faqAnswer}>
									<Translate id="pricing.faq.a.3">
										Right after checkout on the success page, and by email. You can also look it up
										with the email you used at checkout.
									</Translate>
								</p>
							</details>
							<details className={styles.faqItem}>
								<summary className={styles.faqQuestion}>
									<span>
										<Translate id="pricing.faq.q.4">What is a redemption code?</Translate>
									</span>
									<ChevronDown size={18} className={styles.faqChevron} aria-hidden="true" />
								</summary>
								<p className={styles.faqAnswer}>
									<Translate id="pricing.faq.a.4">
										Codes purchased from our domestic channels can be redeemed here to get a license
										bound to your email.
									</Translate>
								</p>
							</details>
							<details className={styles.faqItem}>
								<summary className={styles.faqQuestion}>
									<span>
										<Translate id="pricing.faq.q.5">Does AI editing need a subscription?</Translate>
									</span>
									<ChevronDown size={18} className={styles.faqChevron} aria-hidden="true" />
								</summary>
								<p className={styles.faqAnswer}>
									<Translate id="pricing.faq.a.5">
										No. AI editing uses your own agent and API keys through the local MCP server and
										CLI.
									</Translate>
								</p>
							</details>
						</div>
					</section>
				</div>
			</main>
		</Layout>
	);
}
