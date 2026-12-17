import Translate, { translate } from "@docusaurus/Translate";
import Heading from "@theme/Heading";
import Layout from "@theme/Layout";

import styles from "./flow.module.css";

export default function ChangelogPage() {
	const title = translate({ id: "changelog.meta.title", message: "Changelog" });
	const description = translate({
		id: "changelog.meta.description",
		message: "What's new in OpenScreen.",
	});

	return (
		<Layout title={title} description={description}>
			<main className={styles.page}>
				<div className={`${styles.inner} ${styles.narrow}`}>
					<header className={styles.head}>
						<span className={styles.kicker}>OpenScreen</span>
						<Heading as="h1" className={styles.title}>
							<Translate id="changelog.title">Changelog</Translate>
						</Heading>
						<p className={styles.subtitle}>
							<Translate id="changelog.subtitle">What's new in OpenScreen.</Translate>
						</p>
					</header>

					<div className={styles.card}>
						<div className={styles.entries}>
							<article className={styles.entry}>
								<div className={styles.entryHead}>
									<span className={styles.version}>v2.5.0</span>
									<span className={styles.date}>
										<Translate id="changelog.placeholder.date">December 2026</Translate>
									</span>
								</div>
								<ul className={styles.highlights}>
									<li>
										<Translate id="changelog.placeholder.highlight.1">
											Placeholder entry — replace with the real release notes.
										</Translate>
									</li>
									<li>
										<Translate id="changelog.placeholder.highlight.2">
											Record, edit and export workflow polish.
										</Translate>
									</li>
									<li>
										<Translate id="changelog.placeholder.highlight.3">
											Native compositor and export improvements.
										</Translate>
									</li>
								</ul>
							</article>
						</div>
					</div>
				</div>
			</main>
		</Layout>
	);
}
