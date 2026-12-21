interface AudioLevelMeterProps {
	level: number; // 0-100
	className?: string;
}

const bars = [
	{ threshold: 10, height: "30%" },
	{ threshold: 25, height: "45%" },
	{ threshold: 45, height: "60%" },
	{ threshold: 65, height: "75%" },
	{ threshold: 85, height: "90%" },
];

function getBarColor(level: number, threshold: number) {
	if (!level || level < threshold) return "bg-[var(--border-hi)]";
	if (threshold > 80) return "bg-[var(--danger)]";
	if (threshold > 60) return "bg-[var(--warn)]";
	if (threshold > 40) return "bg-[var(--accent)]";
	return "bg-[var(--accent)]";
}

export function AudioLevelMeter({ level, className = "" }: AudioLevelMeterProps) {
	return (
		<div className={`flex items-end justify-between gap-1.5 h-6 ${className}`}>
			{bars.map((bar, index) => (
				<div
					key={index}
					className={`flex-1 rounded-[1px] transition-all duration-100 ease-out ${getBarColor(level, bar.threshold)}`}
					style={{
						height: level >= bar.threshold ? bar.height : "15%",
						opacity: level >= bar.threshold ? 1 : 0.4,
					}}
				/>
			))}
		</div>
	);
}
