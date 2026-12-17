export interface PlanConfig {
	id: string;
	price: { CNY: number; USD: number };
	devices: number;
}

/** The single one-time plan sold on /pricing/ and /buy/. */
export const lifetimePlan: PlanConfig = {
	id: "lifetime",
	price: { CNY: 199, USD: 39 },
	devices: 2,
};

const CNY_LOCALES = new Set(["zh-CN", "zh-TW"]);

/** Chinese locales see the CNY price, every other locale the USD price. */
export function displayPrice(locale: string): string {
	return CNY_LOCALES.has(locale) ? `¥${lifetimePlan.price.CNY}` : `$${lifetimePlan.price.USD}`;
}
